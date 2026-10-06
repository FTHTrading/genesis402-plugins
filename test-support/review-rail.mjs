// Ported from the task 31 Phase 4 review harness (.forge/review-tests/review-rail.mjs). A configurable 127.0.0.1-only fake rail for scenarios the repo's
// fake rail does not cover: payTo/price changes between probes, cross-origin redirects, arbitrary response bodies.
// No network, no chain, no real payment.
import http from "node:http";

export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const PAY_TO = "0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB";
export const EVIL = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const decode = (s) => { try { return JSON.parse(Buffer.from(String(s), "base64").toString("utf8")); } catch { return null; } };

export function lowRiskBody(extra = {}) {
  return { type: "risk", request_id: "risk_review", subject: { address: "0x1111111111111111111111111111111111111111", chain: "base" }, verdict: "low_risk", score: 0,
    signals: [{ name: "screen:ofac_sdn_treasury", severity: "clear", evidence: "Not listed.", source: "OFAC SDN (Treasury)", status: "CLEAR" }],
    sources: [{ name: "blockchainfraud_registry", ok: true }], generated_at: "2026-10-06T00:00:00Z", evidence_hash: "sha256:" + "ab".repeat(32), ...extra };
}

/**
 * opts.quotes:   [{usd, payTo}] one per unpaid probe (last one repeats)
 * opts.redirect: {status, to, when: "always"|"paid"|"unpaid"} redirect matching requests to `to` + same path
 * opts.body:     body returned on a paid (or free) request
 * opts.free:     answer 200 without payment
 */
export async function startReviewRail(opts = {}) {
  const state = { requests: [], probes: 0 };
  const quotes = opts.quotes || [{ usd: 0.25, payTo: PAY_TO }];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const sig = req.headers["payment-signature"] || req.headers["x-payment"];
      const rec = { method: req.method, path: req.url, headers: { ...req.headers }, body: raw, payment: sig ? decode(sig) : null };
      state.requests.push(rec);
      const send = (status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", connection: "close", ...headers }); res.end(body === undefined ? "" : JSON.stringify(body)); };
      const r = opts.redirect;
      if (r && (r.when === "always" || (r.when === "paid" && sig) || (r.when === "unpaid" && !sig))) return send(r.status, { moved: true }, { location: r.to + req.url });
      if (opts.free) return send(200, opts.body || lowRiskBody());
      if (!sig) {
        const q = quotes[Math.min(state.probes, quotes.length - 1)];
        state.probes += 1;
        const atomic = String(Math.round(q.usd * 1e6));
        const pr = { x402Version: 2, error: "payment_required", resource: { url: "http://rail" + req.url, description: "review", mimeType: "application/json" },
          accepts: [{ scheme: "exact", network: "eip155:8453", asset: BASE_USDC, amount: atomic, payTo: q.payTo, maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2" } }] };
        rec.quoted = q;
        return send(402, pr, { "payment-required": b64(pr) });
      }
      return send(200, opts.body || lowRiskBody(), { "payment-response": b64({ success: true, transaction: "0x" + "fa".repeat(32), network: "eip155:8453" }) });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, state, paid: () => state.requests.filter((q) => q.payment), close: () => new Promise((r) => server.close(r)) };
}

/** Generic x402 payer with NO spend control of its own: pays whatever the 402 at payment time asks. Built the way the
 *  core requires (a factory that receives the fetch to use), it stands in for a caller's payer in LangChain.
 *  Records what it signed. */
export function naivePayer(log = []) {
  return (fetchImpl = fetch) => async (url, init = {}) => {
    const first = await fetchImpl(url, init);
    if (first.status !== 402) return first;
    const pr = decode(first.headers.get("payment-required"));
    const lane = pr.accepts[0];
    log.push({ amount: lane.amount, payTo: lane.payTo });
    const hdr = b64({ x402Version: 2, accepted: { ...lane }, payload: { signature: "0x" + "11".repeat(65), authorization: { value: lane.amount, to: lane.payTo, from: "0x9999999999999999999999999999999999999999" } } });
    return fetchImpl(url, { ...init, headers: { ...(init.headers || {}), "PAYMENT-SIGNATURE": hdr } });
  };
}

export function sigFor(atomic, payTo = PAY_TO) {
  return b64({ x402Version: 2, accepted: { scheme: "exact", network: "eip155:8453", asset: BASE_USDC, amount: String(atomic), payTo }, payload: { signature: "0x" + "11".repeat(65), authorization: { value: String(atomic), to: payTo } } });
}
