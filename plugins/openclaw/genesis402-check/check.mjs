#!/usr/bin/env node
// Genesis402 by UnyKorn: check one address before paying, trading with or approving it.
// Usage: node check.mjs <address> [--chain <chain>] [--ref <your job id>] [--payment-signature-stdin]
// Prints one JSON object. Without a payment signature it only returns the price, payee and origin: nothing is paid.
// Configuration comes from the environment, never from the model's arguments:
//   GENESIS402_ORIGIN             rail origin (default https://twin.unykorn.org); https only, except localhost
//   GENESIS402_PAYMENT_SIGNATURE  an x402 v2 payment the user signed with their own wallet (or pass it on stdin with
//                                 --payment-signature-stdin). It is checked against the quote before it is sent.
//   GENESIS402_OWED_TICKET        owed_ticket from an earlier "paid, not delivered" answer (sent with the same payment)
//   GENESIS402_SETTLE_TICKET      settle_ticket from an earlier "settlement pending" answer (sent with the same payment)
// A payment signature is never accepted on the command line, where process listings and shell history can see it.
// Any argument this script does not know is refused. It pays over x402 only and never reads, holds or asks for a
// private key.
// Exit codes: 0 answered (quote or verdict), 2 bad input (nothing was sent), 1 anything else.
import { formatOutcome, runCheck } from "./check-core.mjs";

const USAGE = "usage: node check.mjs <address> [--chain <chain>] [--ref <your job id>] [--payment-signature-stdin]\n" +
  "  origin: set GENESIS402_ORIGIN; payment signature: GENESIS402_PAYMENT_SIGNATURE or --payment-signature-stdin\n";
const STDIN_TIMEOUT_MS = Math.min(10000, Number(process.env.GENESIS402_STDIN_TIMEOUT_MS) > 0 ? Number(process.env.GENESIS402_STDIN_TIMEOUT_MS) : 10000);
const refuse = (msg) => { process.stderr.write(msg + "\n" + USAGE); process.exitCode = 2; };

/** Parse argv strictly: one address, --chain <v>, --ref <v>, --payment-signature-stdin; anything else is refused. */
function parseArgs(argv) {
  const out = { address: undefined, chain: undefined, ref: undefined, stdin: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--origin" || a.startsWith("--origin=")) return { error: "--origin is not accepted: set GENESIS402_ORIGIN in the skill's configuration." };
    if (a === "--payment-signature" || a.startsWith("--payment-signature=")) return { error: "--payment-signature is not accepted on the command line: pass it on stdin with --payment-signature-stdin or set GENESIS402_PAYMENT_SIGNATURE." };
    if (a === "--payment-signature-stdin") { out.stdin = true; continue; }
    if (a === "--chain" || a === "--ref") {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) return { error: `${a} needs a value.` };
      out[a.slice(2)] = v; i += 1; continue;
    }
    if (a.startsWith("-")) return { error: `unknown argument ${JSON.stringify(a.slice(0, 40))}.` };
    if (out.address !== undefined) return { error: "only one address is accepted; a payment signature never goes on the command line." };
    out.address = a;
  }
  if (out.address === undefined) return { error: "an address is required." };
  return out;
}

function readStdin(timeoutMs) {
  return new Promise((resolve) => {
    let s = ""; let done = false;
    const finish = (v) => { if (done) return; done = true; clearTimeout(t); process.stdin.pause(); process.stdin.removeAllListeners("data"); resolve(v); };
    const t = setTimeout(() => finish(null), timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { s += c; if (s.length > 16384) finish(s); });
    process.stdin.on("end", () => finish(s));
    process.stdin.on("error", () => finish(null));
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) return refuse(args.error);

  const origin = process.env.GENESIS402_ORIGIN || undefined;
  if (origin) {
    let u = null;
    try { u = new URL(origin); } catch { /* handled below */ }
    const local = u && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]");
    if (!u || !(u.protocol === "https:" || (u.protocol === "http:" && local))) return refuse("GENESIS402_ORIGIN must be an https URL (http is allowed only for localhost).");
  }
  let paymentSignature = process.env.GENESIS402_PAYMENT_SIGNATURE || undefined;
  if (args.stdin) {
    const s = await readStdin(STDIN_TIMEOUT_MS);
    if (s === null) { process.stdin.destroy(); return refuse(`no payment signature arrived on stdin within ${Math.round(STDIN_TIMEOUT_MS / 1000)} s; nothing was sent.`); }
    paymentSignature = s.trim() || undefined;
  }

  const input = { address: args.address };
  if (args.chain !== undefined) input.chain = args.chain;
  if (args.ref !== undefined) input.ref = args.ref;
  const opts = { origin, paymentSignature };
  if (process.env.GENESIS402_OWED_TICKET) opts.owedTicket = process.env.GENESIS402_OWED_TICKET;
  if (process.env.GENESIS402_SETTLE_TICKET) opts.settleTicket = process.env.GENESIS402_SETTLE_TICKET;

  const outcome = await runCheck(input, opts);
  process.stdout.write(JSON.stringify({ ...outcome, summary: formatOutcome(outcome) }, null, 2) + "\n");
  // exitCode, not process.exit(): exiting with fetch sockets still closing crashes Node on Windows (0xC0000409).
  process.exitCode = outcome.status === "invalid_input" ? 2 : outcome.status === "checked" || outcome.status === "payment_required" ? 0 : 1;
}

await main();
