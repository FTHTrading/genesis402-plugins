// Plugin contract vs the REAL /check/address on the rail (ported from .forge/recheck-tests/recheck-contract.test.mjs).
// Rail: G402_RAIL_DIR, path to a Genesis402 rail checkout (packages/fth-x402-site); skipped when unset: _ops_check.cjs run(),
// _ops_check_contract.cjs build(), _ops_receipt_sign.cjs paidBody(). The rail's list lookups and RPC are injected as
// plain functions; nothing touches the network. The rail checkout has no node_modules, so viem is resolved from
// plugins/agentkit/node_modules. Skipped when either is absent.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import { normalizeResult, formatOutcome, runCheck as runCheckCore, ADDRESS_REASON_CODES, CHAINS, NOTICE } from "../check-core.mjs";
// /risk-era prices: pin the fallback mode. The default (live) path is tested in live-default.test.mjs.
const runCheck = (i, o = {}) => runCheckCore(i, { live: false, ...o });
import http from "node:http";

import path from "node:path";
import Module from "node:module";
import { fileURLToPath } from "node:url";
const RAIL = (process.env.G402_RAIL_DIR || "").replace(/[\/]$/, "") + "/";
const VIEM_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../plugins/agentkit/node_modules");
const have = fs.existsSync(RAIL + "_ops_check.cjs") && fs.existsSync(path.join(VIEM_DIR, "viem"));
if (have) { process.env.NODE_PATH = [VIEM_DIR, process.env.NODE_PATH].filter(Boolean).join(path.delimiter); Module._initPaths(); }
const require = createRequire(RAIL + "x.cjs");
const check = have ? require("./_ops_check.cjs") : null;
const C = have ? require("./_ops_check_contract.cjs") : null;
const sign = have ? require("./_ops_receipt_sign.cjs") : null;
const A = "0x1111111111111111111111111111111111111111";
const now = new Date().toISOString();
const listsOk = (hits = [], over = {}) => ({ checked: true, expired: [], hits,
  lists: [{ list: "OFAC", status: "ok", published: "2026-10-05", sha256: "ab".repeat(32), fetched_at: now }, { list: "EU", status: "ok", published: "2026-10-01", fetched_at: now }, { list: "UK", status: "ok", published: "2026-10-01", fetched_at: now }].map((l) => ({ ...l, ...(over[l.list] || {}) })) });
const deps = (lists) => ({ screenAddress: () => lists, scam: { lookup: () => ({ status: "ok", hit: false, version: "v1" }) }, rpc: () => ({ ok: true, result: "0x" }) });
// What the client actually receives on a paid 200 (task-server.js:1450-1453): paidBody(receipt, {share, subject_salt}, out).
const served = async (lists, params = { value: A, chain: "base" }) => {
  check._resetCache();
  const out = await check.run(params, deps(lists));
  const ck = C.receiptFields(out);
  return sign.paidBody({ receipt_id: "g402-test", ...ck.fields }, { share: { url: "https://twin.unykorn.org/check/r/AAAAAAAAAAAAAAAAAAAAAA", note: C.SHARE_NOTE }, subject_salt: ck.salt }, out);
};
const view = (body) => { const n = normalizeResult(body, "/check/address"); return { n, s: formatOutcome({ status: "checked", paid: true, price_usd: 0.01, ...n }) }; };

describe("plugin vs real /check/address", { skip: !have && "rail checkout absent" }, () => {
  for (const [list, code] of [["OFAC", "OFAC_SDN_ADDRESS"], ["EU", "EU_FSF_ADDRESS"], ["UK", "UK_SANCTIONS_ADDRESS"]]) {
    test(`R-K1 ${list} hit on a current list: rail says block (${code}); plugin must say block`, async () => {
      const body = await served(listsOk([{ list, list_id: "X-1", status: "ok", list_published: "2026-10-01", name: "Example Entry" }]));
      assert.equal(body.verdict, "block", "rail");
      const { n, s } = view(body);
      assert.equal(n.verdict, "block", `plugin shows ${n.verdict}; first line: ${s.split("\n")[0]} | ${s.split("\n")[1]}`);
    });
  }
  test("R-K2 every rail reason code is known to the plugin", () => {
    const missing = check.CODES.filter((c) => !ADDRESS_REASON_CODES.includes(c));
    assert.deepEqual(missing, []);
  });
  test("R-K3 the plugin accepts only chains the rail accepts (else the agent is told a chain works that is refused)", () => {
    const extra = CHAINS.filter((c) => !check.SUPPORTED_CHAINS.includes(c));
    assert.deepEqual(extra, []);
  });
  test("R-K4 the share link the rail serves (share.url) reaches the user", async () => {
    const body = await served(listsOk());
    const { n, s } = view(body);
    assert.ok(JSON.stringify(n).includes("/check/r/") || s.includes("/check/r/"), "share.url dropped (plugin reads card_url only)");
  });
  test("R-K5 sources keep their file hash (sha256) and on-chain block, which the catalog promises", async () => {
    const body = await served(listsOk());
    const { n } = view(body);
    const ofac = n.sources.find((x) => x.id === "ofac_sdn");
    assert.ok(ofac && ofac.sha256, `ofac source as kept: ${JSON.stringify(ofac)}`);
  });
  test("R-K6 subject_salt (needed to verify receipt.subject_sha256) is kept", async () => {
    const body = await served(listsOk());
    assert.ok(body.subject_salt);
    assert.ok(JSON.stringify(view(body).n).includes(body.subject_salt), "subject_salt dropped");
  });
  test("R-K7 EU file older than 7 days (excluded): coverage partial, and the summary names it as not used", async () => {
    const body = await served(listsOk([], { EU: { status: "excluded", fetched_at: "2026-09-01T00:00:00Z" } }));
    assert.equal(body.coverage, "partial");
    const { n, s } = view(body);
    assert.equal(n.coverage, "partial");
    assert.ok(n.unavailable_sources.includes("eu_fsf") || /eu_fsf[^\n]*(not used|excluded|unavailable)/i.test(s), s.split("\n").filter((l) => /source|list/i.test(l)).join(" | "));
  });
  test("R-K8 stale OFAC file: rail review with LIST_STALE; plugin review and names it", async () => {
    const body = await served(listsOk([], { OFAC: { status: "stale" } }));
    assert.equal(body.verdict, "review");
    const { n, s } = view(body);
    assert.equal(n.verdict, "review");
    assert.ok(n.stale_sources.includes("ofac_sdn") && s.includes("LIST_STALE"));
  });
  test("R-K9 notice is the rail's exact notice (no duplicate 'Service notice' line)", async () => {
    const body = await served(listsOk());
    assert.equal(body.notice, NOTICE);
    assert.ok(!view(body).s.includes("Service notice"));
  });
  test("R-K10 ref: the plugin refuses locally what the rail refuses (non-printable or empty)", async () => {
    const { validateInput } = await import("../check-core.mjs");
    for (const ref of ["", "caf\u00e9", "a\tb"]) {
      let railOk = true; try { check.validate({ value: A, ref }); } catch { railOk = false; }
      const pluginOk = validateInput({ address: A, ref }, { live: true }).ok;
      assert.equal(pluginOk, railOk, `ref ${JSON.stringify(ref)}: plugin ok=${pluginOk}, rail ok=${railOk}`);
    }
  });
});

describe("paid-call failure bodies the rail really sends (task-server.js)", () => {
  const serve = (status, body) => new Promise((resolve) => {
    let n = 0;
    const s = http.createServer((req, res) => {
      const h = { "content-type": "application/json", connection: "close" };
      if (!req.headers["payment-signature"]) { const pr = { x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: "250000", payTo: "0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB" }] }; res.writeHead(402, { ...h, "payment-required": Buffer.from(JSON.stringify(pr)).toString("base64") }); return res.end(JSON.stringify(pr)); }
      n++; res.writeHead(status, h); res.end(JSON.stringify(body));
    });
    s.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((r) => s.close(r)) }));
  });
  const sig = Buffer.from(JSON.stringify({ x402Version: 2, accepted: { network: "eip155:8453", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: "250000", payTo: "0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB" }, payload: { authorization: { value: "250000", to: "0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB" } } })).toString("base64");
  test("R-K11 500 'paid but not delivered' (task-server.js:1488-1511): the user is told money moved and gets the owed_ticket", async () => {
    const r = await serve(500, { error: "required_source_unavailable", payment: { rail: "base:usdc", tx_hash: "0x" + "ab".repeat(32), status: "owed", owed_ticket: "OWED-SECRET-123", redeem: "Re-send ... X-OWED-TICKET" }, message: "Your payment settled but the task did not complete, so we owe you this result. Keep owed_ticket private: it is the only thing that redeems the make-good, and it works once." });
    const out = await runCheck({ address: A }, { origin: r.origin, paymentSignature: sig });
    await r.close();
    const all = JSON.stringify(out) + formatOutcome(out);
    assert.ok(out.paid !== false && all.includes("OWED-SECRET-123"), `status=${out.status} paid=${out.paid}; ticket kept=${all.includes("OWED-SECRET-123")}; text: ${formatOutcome(out).slice(0, 200)}`);
  });
  test("R-K12 503 settlement_pending (task-server.js:1324-1330): never 'Nothing has been paid', and the settle_ticket is kept", async () => {
    const r = await serve(503, { error: "settlement_pending", lane: "base:usdc", tx_hash: null, settle_ticket: "SETTLE-TICKET-9", message: "Your payment may already be on-chain but we could not confirm it yet. Re-send this exact request with the same X-PAYMENT and the header X-SETTLE-TICKET: <settle_ticket> in about a minute." });
    const out = await runCheck({ address: A }, { origin: r.origin, paymentSignature: sig });
    await r.close();
    const text = formatOutcome(out) + JSON.stringify(out);
    assert.ok(!/Nothing has been paid/.test(text) && text.includes("SETTLE-TICKET-9"), `status=${out.status}: ${formatOutcome(out).slice(0, 220)}`);
  });
});
