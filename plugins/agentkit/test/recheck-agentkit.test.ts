// Ported from .forge/recheck-tests/recheck-agentkit.test.ts. AgentKit payment path with the REAL @x402/fetch + @x402/evm 2.28.0 client and a fake signer (no key, no
// chain). Run from plugins/agentkit:
//   node --import ./test/register-agentkit-stub.mjs --test ../../.forge/recheck-tests/recheck-agentkit.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EvmWalletProvider, type Network } from "@coinbase/agentkit";
import { genesis402ActionProvider, x402PaidFetchFromWallet } from "../src/index.ts";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const POLY_USDC = "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359";
const PAY_TO = "0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB";
const EVIL = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const A = "0x1111111111111111111111111111111111111111";
const lane = (amount: string, payTo = PAY_TO, network = "eip155:8453", asset = USDC) => ({ scheme: "exact", network, asset, amount, payTo, maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2" } });
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

class W extends EvmWalletProvider {
  signCalls: any[] = [];
  network: Network = { protocolFamily: "evm", networkId: "base-mainnet", chainId: "8453" };
  getAddress() { return "0x9999999999999999999999999999999999999999"; }
  getNetwork() { return this.network; }
  getName() { return "fake"; }
  toSigner() { return { address: this.getAddress() as `0x${string}`, signTypedData: async (a: any) => { this.signCalls.push(a); return ("0x" + "11".repeat(65)) as `0x${string}`; } }; }
  async readContract(): Promise<unknown> { throw new Error("none"); }
}

/** lanesAt(n): accepts for the n-th unpaid request; paid: (n) => status for the n-th paid request (default 200). */
async function rail(lanesAt: (n: number) => any[], paid: (n: number) => number = () => 200) {
  const st = { unpaid: 0, paid: 0, sigs: [] as any[] };
  const s = http.createServer((req, res) => {
    let raw = ""; req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const sig = req.headers["payment-signature"] || req.headers["x-payment"];
      const h: Record<string, string> = { "content-type": "application/json", connection: "close" };
      if (!sig) { const pr = { x402Version: 2, resource: { url: "x" }, accepts: lanesAt(st.unpaid++) }; res.writeHead(402, { ...h, "payment-required": b64(pr) }); return res.end(JSON.stringify(pr)); }
      st.sigs.push(JSON.parse(Buffer.from(String(sig), "base64").toString()));
      const code = paid(st.paid++);
      if (code === 402) { const pr = { x402Version: 2, resource: { url: "x" }, accepts: lanesAt(0) }; res.writeHead(402, { ...h, "payment-required": b64(pr) }); return res.end(JSON.stringify(pr)); }
      res.writeHead(code, h); res.end(JSON.stringify({ type: "risk", verdict: "low_risk", signals: [], sources: [] }));
    });
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  return { origin: `http://127.0.0.1:${(s.address() as any).port}`, st, close: () => new Promise((r) => s.close(r)) };
}
const invoke = async (origin: string, args: any, cfg: any = {}, w = new W()) => ({ out: JSON.parse(await genesis402ActionProvider({ origin, ...cfg }).getActions(w)[0].invoke(args)), w });

test("R-A1 pay-time 402 lists a rogue lane FIRST and the quoted lane second: only the quoted lane is signed", async () => {
  const r = await rail((n) => (n === 0 ? [lane("10000")] : [lane("10000", EVIL), lane("10000")]));
  const { out, w } = await invoke(r.origin, { address: A, confirm_price_usd: 0.01 });
  await r.close();
  assert.equal(w.signCalls.length, 1, `signCalls ${w.signCalls.length}, outcome ${out.status}`);
  assert.equal(String(w.signCalls[0].message.to).toLowerCase(), PAY_TO.toLowerCase());
  assert.equal(String(w.signCalls[0].message.value), "10000");
});

test("R-A2 pay-time 402 changes only the asset (same payTo/amount): nothing signed", async () => {
  const r = await rail((n) => (n === 0 ? [lane("10000")] : [lane("10000", PAY_TO, "eip155:8453", "0x0000000000000000000000000000000000000bad")]));
  const { out, w } = await invoke(r.origin, { address: A, confirm_price_usd: 0.01 });
  await r.close();
  assert.equal(w.signCalls.length, 0); assert.equal(out.status, "quote_changed");
});

test("R-A3 pay-time 402 offers only a Polygon lane: nothing signed", async () => {
  const r = await rail((n) => (n === 0 ? [lane("10000")] : [lane("10000", PAY_TO, "eip155:137", POLY_USDC)]));
  const { out, w } = await invoke(r.origin, { address: A, confirm_price_usd: 0.01 });
  await r.close();
  assert.equal(w.signCalls.length, 0); assert.equal(out.status, "quote_changed");
});

test("R-A4 spend control alone stops an amount above the quote (policy bypassed by a quote that names the higher lane)", async () => {
  const r = await rail(() => [lane("500000")]);
  const w = new W();
  const quote = { usd: 0.25, atomic: "500000", network: "eip155:8453", network_label: "Base", asset: USDC, pay_to: PAY_TO };
  const pf = await x402PaidFetchFromWallet(w as any, { quote: quote as any, capUsd: 0.25, fetch });
  let err: unknown = null;
  try { await pf(r.origin + "/risk", { method: "POST", body: "{}" }); } catch (e) { err = e; }
  await r.close();
  assert.equal(w.signCalls.length, 0, "spend control did not stop a 500000 atomic payment against a $0.25 control");
  assert.ok(err);
});

test("R-A5 rail answers the paid request with 402 again: the client does not sign a second time", async () => {
  const r = await rail(() => [lane("10000")], () => 402);
  const { out, w } = await invoke(r.origin, { address: A, confirm_price_usd: 0.01 });
  await r.close();
  assert.ok(w.signCalls.length <= 1, `signed ${w.signCalls.length} times`);
  assert.notEqual(out.paid, true);
});

test("R-A6 confirm_price_usd below the quote: nothing signed", async () => {
  const r = await rail(() => [lane("10000")]);
  const { out, w } = await invoke(r.origin, { address: A, confirm_price_usd: 0.005 });
  await r.close();
  assert.equal(w.signCalls.length, 0); assert.equal(out.status, "price_not_confirmed");
});

for (const v of [Number.NaN, Infinity, "abc", "10", -1, 0]) {
  test(`R-A7 maxPriceUsd ${JSON.stringify(v)} (config typed loosely): nothing above the cap ($0.05 live) is ever signed`, async () => {
    const r = await rail(() => [lane("2000000")]);
    const { out, w } = await invoke(r.origin, { address: A, confirm_price_usd: 2 }, { maxPriceUsd: v as any });
    await r.close();
    assert.equal(w.signCalls.length, 0, `status ${out.status}`);
  });
}

test("R-A8 wallet on base-sepolia: nothing signed, quote returned with a note", async () => {
  const r = await rail(() => [lane("10000")]);
  const w = new W(); w.network = { protocolFamily: "evm", networkId: "base-sepolia", chainId: "84532" };
  const { out } = await invoke(r.origin, { address: A, confirm_price_usd: 0.01 }, {}, w);
  await r.close();
  assert.equal(w.signCalls.length, 0); assert.equal(out.status, "payment_required"); assert.ok(out.note);
});

test("R-A9 the signed authorization carries exactly the quoted amount and payee (EIP-712 message)", async () => {
  const r = await rail(() => [lane("10000")]);
  const { out, w } = await invoke(r.origin, { address: A, confirm_price_usd: 0.01 });
  await r.close();
  assert.equal(out.status, "checked");
  assert.equal(String(w.signCalls[0].message.value), "10000");
  assert.equal(r.st.sigs[0].payload.authorization.value, "10000");
});
