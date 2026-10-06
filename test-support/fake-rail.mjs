// Local fake of the Genesis402 rail for tests. Listens on 127.0.0.1 only. No network, no chain, no real payment.
//
// Shape copied from the served rail (checked 2026-10-06, free GETs only):
//   - GET  /.well-known/x402         -> { x402Version: 2, services: [...] }
//   - POST /<task> {params}          -> 402 + base64 JSON `payment-required` header (x402 v2) when unpaid
//   - POST /<task> + PAYMENT-SIGNATURE -> 200 + base64 JSON `payment-response` header
//   - POST /__validate               -> { checked, valid, message }
// The fake accepts any well-formed payment header whose signed amount equals its current price. It records every
// request so tests can assert which headers were (and were not) sent.
import http from "node:http";

export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const POLYGON_USDC = "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359";
export const SOLANA_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const PAY_TO = "0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB";

// Fixture addresses. The last hex digit picks the /risk band (and /check verdict).
export const ADDR = {
  clean: "0x1111111111111111111111111111111111111111",
  medium: "0x2222222222222222222222222222222222222222",
  listed: "0x3333333333333333333333333333333333333333",
  unscored: "0x4444444444444444444444444444444444444444",
  high: "0x5555555555555555555555555555555555555555",
  // /risk "listed" because of a community blocklist hit only (not an official government list)
  community: "0x6666666666666666666666666666666666666666",
  // /risk "listed" only because a registry row came back UNAVAILABLE (/risk counts any non-CLEAR row as a hit)
  rowUnavailable: "0x7777777777777777777777777777777777777777"
};

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

function riskBody(address, chain) {
  const a = address.toLowerCase();
  const base = { type: "risk", request_id: "risk_fake0001", subject: { address: a, chain }, generated_at: "2026-10-06T00:00:00Z", evidence_hash: "sha256:" + "ab".repeat(32) };
  const screenClear = { name: "screen:ofac_sdn_treasury", severity: "clear", evidence: "Not listed.", source: "OFAC SDN (Treasury)", status: "CLEAR" };
  const communityClear = { name: "screen:community_scam_address_blocklists", severity: "clear", evidence: "Not listed.", source: "Community scam-address blocklists", status: "CLEAR" };
  if (a === ADDR.listed) return { ...base, verdict: "listed", score: 30, signals: [{ name: "screen:ofac_sdn_treasury", severity: "high", evidence: "Listed on the OFAC SDN digital-currency list", source: "OFAC SDN (Treasury)", status: "HIT" }, communityClear], coverage: { signals_assessed: 2, signals_unavailable: 0 } };
  if (a === ADDR.community) return { ...base, verdict: "listed", score: 30, signals: [screenClear, { name: "screen:community_scam_address_blocklists", severity: "high", evidence: "Listed on a community scam-address blocklist", source: "Community scam-address blocklists", status: "HIT" }], coverage: { signals_assessed: 2, signals_unavailable: 0 } };
  if (a === ADDR.rowUnavailable) return { ...base, verdict: "listed", score: 30, signals: [{ name: "screen:ofac_sdn_treasury", severity: "high", evidence: "UNAVAILABLE", source: "OFAC SDN (Treasury)", status: "UNAVAILABLE" }, communityClear], coverage: { signals_assessed: 2, signals_unavailable: 0 } };
  if (a === ADDR.high) return { ...base, verdict: "high_risk", score: 42, signals: [screenClear, { name: "explorer:scam_flag", severity: "high", evidence: "Explorer marks this address as a scam" }, { name: "activity:age", severity: "warning", evidence: "First seen 2 days ago" }], coverage: { signals_assessed: 3, signals_unavailable: 0 } };
  if (a === ADDR.medium) return { ...base, verdict: "medium_risk", score: 12, signals: [screenClear, { name: "token:holders", severity: "warning", evidence: "Top holder owns 61% of supply" }, { name: "explorer:tags", severity: "unavailable", evidence: "Explorer did not answer" }], coverage: { signals_assessed: 2, signals_unavailable: 1 } };
  if (a === ADDR.unscored) return { ...base, verdict: "not_scored", verdict_reason: "screening_unavailable", score: null, signals: [{ name: "screen:registry", severity: "unavailable", evidence: "Registry timed out" }], coverage: { signals_assessed: 0, signals_unavailable: 1 } };
  return { ...base, verdict: "low_risk", score: 0, signals: [screenClear, { name: "activity:age", severity: "info", evidence: "Active for 400 days" }], coverage: { signals_assessed: 2, signals_unavailable: 0 } };
}

// /check/address response in the shape the real rail serves on a paid 200 (release-1006c: _ops_check.cjs run(),
// _ops_check_contract.cjs build(), task-server.js paidBody(receipt, {share, subject_salt}, out)).
export const NOTICE = "Screening signal from public data. Not a legal or compliance determination, not KYC, not advice. Absence from a list is not a clearance.";
const SHARE_NOTE = "This page shows no payer details. Payments on public chains such as Base are visible on-chain.";
// Fixture for "branch on code, not text": the detail mentions OFAC but the code is a scam-list hit.
ADDR.misleadingText = "0x8888888888888888888888888888888888888888";
ADDR.euListed = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
ADDR.ukListed = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
function checkAddressBody(value, chain, ref) {
  const a = value.toLowerCase();
  const ch = (chain || "base").trim().toLowerCase();
  const ofac = { id: "ofac_sdn", publisher: "US Treasury OFAC", version: "2026-10-05", sha256: "ab".repeat(32), fetched_at: "2026-10-06T00:00:12Z", status: "ok" };
  const eu = { id: "eu_fsf", publisher: "European Union (EU consolidated financial sanctions list)", version: "2026-10-01", fetched_at: "2026-10-06T00:00:12Z", status: "ok" };
  const uk = { id: "uk_sanctions_list", publisher: "UK FCDO (UK Sanctions List)", version: "2026-10-01", fetched_at: "2026-10-06T00:00:12Z", status: "ok" };
  const scam = { id: "scamsniffer_addresses", publisher: "ScamSniffer (open, 7-day delayed)", version: "deadbeef", fetched_at: "2026-10-06T00:00:12Z", status: "ok", licence: "GPL-3.0" };
  const rpc = { id: "rpc:" + ch, publisher: "public RPC (rail provider list)", block: 21483300, fetched_at: "2026-10-06T00:00:12Z", status: "ok" };
  const out = { check: "address", check_version: "1.0.0", subject: { kind: "address", value, normalized: value, chain: ch }, coverage: "full", sources: [ofac, eu, uk, scam, rpc], as_of: "2026-10-06T05:31:02Z", cache: { hit: false, age_s: 0, ttl_s: 3600 }, evidence_sha256: "cd".repeat(32), notice: NOTICE };
  if (ref !== undefined) out.ref = ref;
  const eoa = { code: "EOA", severity: "info", source: "rpc:" + ch, detail: "No bytecode at this address on Base." };
  const sanctioned = (code, source, label) => ({ code, severity: "block", source, ref: "X:1", detail: "An official sanctions list names this address (" + label + ", published 2026-10-01, entry X-1)." });
  let body;
  if (a === ADDR.listed) body = { ...out, verdict: "block", reasons: [sanctioned("OFAC_SDN_ADDRESS", "ofac_sdn", "OFAC SDN"), eoa] };
  else if (a === ADDR.euListed) body = { ...out, verdict: "block", reasons: [sanctioned("EU_FSF_ADDRESS", "eu_fsf", "EU consolidated list"), eoa] };
  else if (a === ADDR.ukListed) body = { ...out, verdict: "block", reasons: [sanctioned("UK_SANCTIONS_ADDRESS", "uk_sanctions_list", "UK Sanctions List"), eoa] };
  else if (a === ADDR.community || a === ADDR.high) body = { ...out, verdict: "review", reasons: [{ code: "SCAM_LIST_ADDRESS", severity: "review", source: "scamsniffer_addresses", detail: "An open community scam-address list names this address (ScamSniffer, 7-day delayed data). Community data, not an official list." }] };
  else if (a === ADDR.misleadingText) body = { ...out, verdict: "review", reasons: [{ code: "SCAM_LIST_ADDRESS", severity: "review", source: "scamsniffer_addresses", detail: "Reported as impersonating an OFAC-listed wallet" }] };
  else if (a === ADDR.medium || a === ADDR.unscored) body = { ...out, verdict: "review", coverage: "partial", sources: [ofac, eu, uk, { ...scam, status: "unavailable", version: undefined }, rpc], reasons: [{ code: "PROXY_UPGRADEABLE", severity: "review", source: "rpc:" + ch, detail: "The EIP-1967 implementation slot is set: the code behind this address can change." }, { code: "CONTRACT", severity: "info", source: "rpc:" + ch, detail: "Bytecode is deployed at this address on Base." }] };
  else body = { ...out, verdict: "pass", reasons: [eoa] };
  const receipt = { receipt_id: "g402-fake01", verdict: body.verdict, coverage: body.coverage, subject_sha256: "ef".repeat(32), evidence_sha256: body.evidence_sha256, signature: "ed25519:fake" };
  return { ok: true, receipt, share: { url: "https://twin.unykorn.org/check/r/AAAAAAAAAAAAAAAAAAAAAA", note: SHARE_NOTE }, subject_salt: "ab".repeat(16), ...body, receipt };
}
const CHECK_PARAMS = ["value", "address", "chain", "ref", "max_age_s"];

/**
 * @param {{ checkLive?: boolean, prices?: { risk?: number, check?: number }, priceOnPay?: number|null }} [opts]
 *   checkLive  - serve POST /check/address (+ the POST /check and GET /check/address aliases); otherwise 404, as today
 *   priceOnPay - if set, the price quoted on the SECOND unpaid probe (simulates a price change between quote and pay)
 */
export async function startFakeRail(opts = {}) {
  const state = {
    checkLive: !!opts.checkLive,
    prices: { risk: 0.25, check: 0.01, ...(opts.prices || {}) },
    priceOnPay: opts.priceOnPay ?? null,
    requests: [],
    probes: 0,
    status503: false
  };
  const priceOf = (task) => {
    const p = state.prices[task];
    if (state.priceOnPay != null && state.probes > 1) return state.priceOnPay;
    return p;
  };
  const accepts = (usd, resource) => {
    const atomic = String(Math.round(usd * 1e6));
    return [
      { scheme: "exact", network: "eip155:8453", asset: BASE_USDC, amount: atomic, payTo: PAY_TO, maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2" } },
      { scheme: "exact", network: "eip155:137", asset: POLYGON_USDC, amount: atomic, maxAmountRequired: atomic, payTo: PAY_TO, maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2" } },
      { scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", asset: SOLANA_USDC, amount: atomic, maxAmountRequired: atomic, payTo: "52EqTZigRAnBphuYAuREjQJx5H5ryyc1RETpDR2dZFQp", maxTimeoutSeconds: 300, extra: { feePayer: "BFK9TLC3edb13K6v4YyH3DwPb5DSUpkWvb7XnqCL9b4F" } }
    ];
  };
  const services = () => {
    const s = [{ name: "risk", endpoint: `${origin}/risk`, title: "Wallet / token / contract risk snapshot (Base, Polygon)", parameters: { address: "required", chain: "optional: base | polygon" }, price: { usd: state.prices.risk } }];
    if (state.checkLive) s.push({ name: "check-address", endpoint: `${origin}/check/address`, title: "Pre-flight address check: pass/review/block", parameters: { value: "required", chain: "optional", ref: "optional" }, price: { usd: state.prices.check } });
    return s;
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url, "http://127.0.0.1");
      const rec = { method: req.method, path: url.pathname, headers: { ...req.headers }, body: raw };
      state.requests.push(rec);
      const send = (status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", connection: "close", ...headers }); res.end(JSON.stringify(body)); };

      if (req.method === "GET" && url.pathname === "/.well-known/x402") return send(200, { x402Version: 2, provider: "fake", services: services() });
      if (req.method === "POST" && url.pathname === "/__validate") {
        let j = {}; try { j = JSON.parse(raw || "{}"); } catch {}
        const addr = j.params && (j.params.address ?? j.params.value);
        const valid = typeof addr === "string" && /^0x[0-9a-fA-F]{40}$/.test(addr);
        return send(200, { checked: true, valid, message: valid ? undefined : "address must be a 0x-prefixed 40-hex EVM address" });
      }
      const task = url.pathname === "/risk" ? "risk" : (url.pathname === "/check/address" || url.pathname === "/check") ? "check" : null;
      const getAlias = req.method === "GET" && url.pathname === "/check/address";
      if (!task || (req.method !== "POST" && !getAlias)) return send(404, { error: "not_found" });
      if (task === "check" && !state.checkLive) return send(404, { error: "not_found" });
      if (state.status503) return send(503, { error: "no_lane_available", charged: false });

      let parsed = {}; try { parsed = getAlias ? { params: Object.fromEntries(url.searchParams) } : JSON.parse(raw || "{}"); } catch { return send(400, { error: "invalid_json" }); }
      const p = parsed.params && typeof parsed.params === "object" ? parsed.params : parsed;
      if (task === "check") {
        const extra = Object.keys(p).filter((k) => !CHECK_PARAMS.includes(k));
        if (extra.length) return send(400, { error: "invalid_input", message: "unknown params: " + extra.join(", ") });
        if (typeof p.value !== "string" || !p.value || p.value.length > 200) return send(400, { error: "invalid_input", message: "value is required" });
        if (p.ref !== undefined && (typeof p.ref !== "string" || p.ref.length > 64)) return send(400, { error: "invalid_input", message: "ref must be at most 64 characters" });
      } else if (typeof p.address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(p.address) && !(task === "check" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.address))) return send(400, { error: "invalid_input", message: "address is required (refused before any payment was read; nothing was charged)" });
      if (task === "risk" && p.chain && !["base", "polygon"].includes(p.chain)) return send(400, { error: "unsupported_chain", message: "chain must be base or polygon" });

      const sig = req.headers["payment-signature"] || req.headers["x-payment"];
      if (!sig) {
        state.probes += 1;
        const usd = priceOf(task);
        const pr = { x402Version: 2, error: "payment_required", resource: { url: origin + url.pathname, description: `fake ${task}`, mimeType: "application/json" }, accepts: accepts(usd) };
        rec.quotedUsd = usd;
        return send(402, pr, { "payment-required": b64(pr) });
      }
      // Paid path: decode the header, check the signed amount equals the CURRENT price.
      let payload = null;
      try { payload = JSON.parse(Buffer.from(String(sig), "base64").toString("utf8")); } catch {}
      rec.payment = payload;
      const signedAtomic = payload && (payload.accepted?.amount ?? payload.payload?.authorization?.value ?? payload.amount);
      const want = String(Math.round(state.prices[task] * 1e6));
      if (!payload || String(signedAtomic) !== want) return send(402, { error: "payment_invalid", message: `signed amount ${signedAtomic} != ${want}` });
      const body = task === "risk" ? riskBody(p.address, p.chain || "base") : checkAddressBody(p.value, p.chain, p.ref);
      return send(200, body, { "payment-response": b64({ success: true, transaction: "0x" + "fa".repeat(32), network: payload.accepted?.network || "eip155:8453", payer: payload.payload?.authorization?.from || null }) });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    state,
    paymentRequests: () => state.requests.filter((r) => r.headers["payment-signature"] || r.headers["x-payment"]),
    close: () => new Promise((r) => server.close(r))
  };
}

/** A minimal x402 v2 payment header for tests: base64 JSON for one lane (amount, payTo, asset, network). */
export function fakePaymentHeader(atomic, network = "eip155:8453", payTo = PAY_TO, asset = BASE_USDC) {
  return b64({ x402Version: 2, accepted: { scheme: "exact", network, asset, amount: String(atomic), payTo }, payload: { signature: "0x" + "11".repeat(65), authorization: { value: String(atomic), to: payTo, from: "0x9999999999999999999999999999999999999999" } } });
}

/**
 * A payer in the shape the core requires: a factory that receives the fetch to use (the core passes a guarded fetch)
 * and returns a fetch that reads the 402 and pays the Base lane, like @x402/fetch's wrapped fetch.
 */
export function fakePayer(log = []) {
  return (fetchImpl = fetch) => async (url, init = {}) => {
    const first = await fetchImpl(url, init);
    if (first.status !== 402) return first;
    const pr = JSON.parse(Buffer.from(first.headers.get("payment-required"), "base64").toString("utf8"));
    const lane = pr.accepts.find((a) => a.network === "eip155:8453");
    log.push({ url, amount: lane.amount, payTo: lane.payTo });
    return fetchImpl(url, { ...init, headers: { ...(init.headers || {}), "PAYMENT-SIGNATURE": fakePaymentHeader(lane.amount, lane.network, lane.payTo, lane.asset) } });
  };
}
