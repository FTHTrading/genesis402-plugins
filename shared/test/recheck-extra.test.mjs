// Re-review decisions (task 31, delegated by Kevan via the coordinator), each asserting the SAFE behaviour.
// Fake rails on 127.0.0.1 only.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import * as core from "../check-core.mjs";

// These tests exercise the /risk fallback and core mechanics with /risk-era prices, so they pin live: false.
// The default (CHECK_ENDPOINT_LIVE = true) path is tested in live-default.test.mjs.
const fallback = (i, o = {}) => core.runCheck(i, { live: false, ...o });
import { startFakeRail, ADDR, fakePayer, fakePaymentHeader, NOTICE } from "../../test-support/fake-rail.mjs";

const A = "0x1111111111111111111111111111111111111111";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0x7d9a65d06dcc435a52D5880C6310Bd6E96c156DB";
const MAY_BE_TAKEN = "Your payment may already have been taken. Do not pay again.";
const lane = { scheme: "exact", network: "eip155:8453", asset: BASE_USDC, amount: "250000", payTo: PAY_TO, maxTimeoutSeconds: 300 };
const goodPayment = { x402Version: 2, accepted: lane, payload: { signature: "0x" + "11".repeat(65), authorization: { from: "0x9999999999999999999999999999999999999999", to: PAY_TO, value: "250000" } } };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

/** A rail that quotes 250000 and answers the paid request with `status` + `body`, recording every request's headers. */
function serve(status, body, { bodyBytes = null } = {}) {
  return new Promise((resolve) => {
    const seen = [];
    const s = http.createServer((req, res) => {
      seen.push({ ...req.headers });
      const h = { "content-type": "application/json", connection: "close" };
      if (!req.headers["payment-signature"] && !req.headers["x-payment"]) {
        const pr = { x402Version: 2, accepts: [lane] };
        res.writeHead(402, { ...h, "payment-required": b64(pr) }); return res.end(JSON.stringify(pr));
      }
      res.writeHead(status, h); res.end(bodyBytes !== null ? bodyBytes : JSON.stringify(body));
    });
    s.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${s.address().port}`, seen, close: () => new Promise((r) => s.close(r)) }));
  });
}

describe("C-1 official-list codes", () => {
  test("reason codes mirror the rail's closed list exactly, in order", () => {
    assert.deepEqual([...core.ADDRESS_REASON_CODES], ["OFAC_SDN_ADDRESS", "EU_FSF_ADDRESS", "UK_SANCTIONS_ADDRESS", "LIST_STALE", "SCAM_LIST_ADDRESS", "BAD_CHECKSUM", "FORMAT_AMBIGUOUS", "CONTRACT", "PROXY_UPGRADEABLE", "EOA", "NO_ACTIVITY"]);
    assert.deepEqual([...core.OFFICIAL_CODES], ["OFAC_SDN_ADDRESS", "EU_FSF_ADDRESS", "UK_SANCTIONS_ADDRESS"]);
  });
  for (const [code, source] of [["OFAC_SDN_ADDRESS", "ofac_sdn"], ["EU_FSF_ADDRESS", "eu_fsf"], ["UK_SANCTIONS_ADDRESS", "uk_sanctions_list"]]) {
    test(`${code} with severity block gives block, with no 'without an official-list reason code' line`, () => {
      const n = core.normalizeResult({ verdict: "block", reasons: [{ code, severity: "block", source, detail: "An official sanctions list names this address." }], sources: [] }, "/check/address");
      assert.equal(n.verdict, "block");
      assert.ok(!JSON.stringify(n).includes("without an official-list reason code"));
      assert.match(n.headline, /^An official sanctions list names this address\./);
    });
  }
  test("an official code with severity review (stale list) does not give block", () => {
    const n = core.normalizeResult({ verdict: "block", reasons: [{ code: "EU_FSF_ADDRESS", severity: "review", source: "eu_fsf" }], sources: [] }, "/check/address");
    assert.equal(n.verdict, "review");
  });
  test("LIST_STALE is a known code, kept as is", () => {
    const n = core.normalizeResult({ verdict: "review", reasons: [{ code: "LIST_STALE", severity: "review", source: "ofac_sdn" }], sources: [] }, "/check/address");
    assert.equal(n.reasons[0].code, "LIST_STALE");
  });
  test("EU and UK hits from the fake rail (real response shape) block end to end", async () => {
    const rail = await startFakeRail({ checkLive: true });
    for (const addr of [ADDR.euListed, ADDR.ukListed]) {
      const o = await fallback({ address: addr }, { origin: rail.origin, live: true, payer: fakePayer(), confirmUsd: 0.01 });
      assert.equal(o.verdict, "block", JSON.stringify(o.reasons));
    }
    await rail.close();
  });
});

describe("I-R1 payment header read exactly as the rail reads it", () => {
  test("both X-PAYMENT and PAYMENT-SIGNATURE on one request: refused, nothing forwarded", async () => {
    const r = await serve(200, { verdict: "pass" });
    const out = await fallback({ address: A }, { origin: r.origin, confirmUsd: 0.25, payer: (f) => async (url, init) => {
      await f(url, init);
      return f(url, { ...init, headers: { ...init.headers, "PAYMENT-SIGNATURE": b64(goodPayment), "X-PAYMENT": b64(goodPayment) } });
    } });
    await r.close();
    assert.equal(out.status, "quote_changed");
    assert.equal(out.message, core.QUOTE_CHANGED);
    assert.equal(r.seen.filter((h) => h["x-payment"] || h["payment-signature"]).length, 0);
  });
  test("raw JSON is read as the rail reads it (accepted when it matches the quote)", () => {
    const q = { usd: 0.25, atomic: "250000", network: "eip155:8453", asset: BASE_USDC, pay_to: PAY_TO };
    assert.equal(core.checkSignedPayment(JSON.stringify(goodPayment), q).ok, true);
    assert.equal(core.checkSignedPayment("  " + b64(goodPayment) + "  ", q).ok, true);
  });
  test("non-canonical base64 is refused (it could be read more than one way)", () => {
    const q = { usd: 0.25, atomic: "250000", network: "eip155:8453", asset: BASE_USDC, pay_to: PAY_TO };
    for (const h of [Buffer.from(JSON.stringify(goodPayment)).toString("base64url"), b64(goodPayment) + "=", b64(goodPayment).slice(0, -2) + "!" + b64(goodPayment).slice(-2)]) {
      assert.equal(core.checkSignedPayment(h, q).ok, false, h.slice(-6));
    }
  });
  test("every authorization shape the rail accepts must agree with the quote; a missing value or payee is refused", () => {
    const q = { usd: 0.25, atomic: "250000", network: "eip155:8453", asset: BASE_USDC, pay_to: PAY_TO };
    const auth = goodPayment.payload.authorization;
    assert.equal(core.checkSignedPayment(b64({ ...goodPayment, payload: { signature: "0x1", auth } }), q).ok, true);
    assert.equal(core.checkSignedPayment(b64({ ...goodPayment, payload: { signature: "0x1", ...auth } }), q).ok, true);
    assert.equal(core.checkSignedPayment(b64({ ...goodPayment, payload: { signature: "0x1", authorization: auth, auth: { ...auth, value: "500000" } } }), q).ok, false);
    assert.equal(core.checkSignedPayment(b64({ ...goodPayment, payload: { signature: "0x1", authorization: auth }, authorization: { ...auth, to: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" } }), q).ok, false);
    assert.equal(core.checkSignedPayment(b64({ ...goodPayment, payload: { signature: "0x1", authorization: { from: auth.from } } }), q).ok, false);
  });
});

describe("I-R2 MPP credentials are refused (x402 only)", () => {
  test("Authorization: Payment from a payer is refused before it leaves", async () => {
    const r = await serve(200, { verdict: "pass" });
    const out = await fallback({ address: A }, { origin: r.origin, confirmUsd: 0.25, payer: (f) => async (url, init) => {
      await f(url, init);
      return f(url, { ...init, headers: { ...init.headers, Authorization: "Payment abc" } });
    } });
    await r.close();
    assert.equal(out.status, "unsupported_payment");
    assert.match(out.message, /x402 only/);
    assert.equal(r.seen.filter((h) => h.authorization || h["payment-authorization"]).length, 0);
  });
  test("the 402 handed to the payer carries no MPP challenge", async () => {
    const s = http.createServer((req, res) => {
      const pr = { x402Version: 2, accepts: [lane] };
      res.writeHead(402, { "content-type": "application/json", connection: "close", "payment-required": b64(pr), "www-authenticate": 'Payment id="c1", method="usdc"' });
      res.end(JSON.stringify(pr));
    });
    await new Promise((r) => s.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${s.address().port}`;
    const g = core.guardedFetchFor(origin, "/risk", { usd: 0.25, atomic: "250000", network: "eip155:8453", asset: BASE_USDC, pay_to: PAY_TO });
    const res = await g.fetch(origin + "/risk", { method: "POST", body: "{}" });
    await new Promise((r) => s.close(r));
    assert.equal(res.status, 402);
    assert.equal(res.headers.get("www-authenticate"), null);
  });
});

describe("I-R3 after money may have moved: paid unknown, ticket kept, never 'Nothing has been paid'", () => {
  const cases = [
    ["500 owed_ticket", 500, { error: "required_source_unavailable", payment: { rail: "base:usdc", tx_hash: "0x" + "ab".repeat(32), status: "owed", owed_ticket: "OWED-1", redeem: "Re-send with X-OWED-TICKET" }, message: "Your payment settled but the task did not complete." }, "paid_not_delivered", "OWED-1"],
    ["503 settlement_pending", 503, { error: "settlement_pending", lane: "base:usdc", tx_hash: null, settle_ticket: "SETTLE-1", message: "Your payment may already be on-chain." }, "settlement_pending", "SETTLE-1"],
    ["409 already_delivered", 409, { error: "already_delivered", rail: "base:usdc", tx_hash: "0x" + "cd".repeat(32), prior_receipt: "g402-1" }, "already_delivered", "0x" + "cd".repeat(32)],
    ["any body with tx_hash", 500, { error: "task_execution_failed", tx_hash: "0x" + "ef".repeat(32) }, "paid_not_delivered", "0x" + "ef".repeat(32)]
  ];
  for (const [name, status, body, want, keep] of cases) {
    test(name, async () => {
      const r = await serve(status, body);
      const out = await fallback({ address: A }, { origin: r.origin, paymentSignature: b64(goodPayment) });
      await r.close();
      const text = core.formatOutcome(out);
      assert.equal(out.status, want);
      assert.equal(out.paid, "unknown");
      assert.ok(text.includes(MAY_BE_TAKEN), text);
      assert.ok(text.includes(keep) && JSON.stringify(out).includes(keep), "ticket or tx hash kept");
      assert.doesNotMatch(text, /Nothing has been paid/);
    });
  }
  test("a ticket is sent back on retry with the same signed payment", async () => {
    const r = await serve(200, { verdict: "pass", reasons: [], sources: [] });
    await fallback({ address: A }, { origin: r.origin, paymentSignature: b64(goodPayment), owedTicket: "OWED-1" });
    await fallback({ address: A }, { origin: r.origin, paymentSignature: b64(goodPayment), settleTicket: "SETTLE-1" });
    await r.close();
    const paid = r.seen.filter((h) => h["payment-signature"]);
    assert.equal(paid[0]["x-owed-ticket"], "OWED-1");
    assert.equal(paid[1]["x-settle-ticket"], "SETTLE-1");
  });
  test("a ticket without a signed payment is refused (the rail needs the same authorization)", async () => {
    const out = await fallback({ address: A }, { origin: "http://127.0.0.1:9", owedTicket: "OWED-1" });
    assert.equal(out.status, "invalid_input");
  });
  test("503 with charged:false after a payment says nothing was charged and the list was too old", async () => {
    const r = await serve(503, { error: "sanctions_lists_unavailable", charged: false, message: "The OFAC SDN list file is ... older than 7 days, so this check was not run." });
    const out = await fallback({ address: A }, { origin: r.origin, paymentSignature: b64(goodPayment) });
    await r.close();
    assert.equal(out.paid, false);
    assert.match(out.message, /list too old to use; this check was not delivered/);
    assert.match(out.message, /Nothing was charged/);
  });
});

describe("minor re-review findings", () => {
  test("M-R2: a response body over 256 KB is refused", async () => {
    const r = await serve(200, null, { bodyBytes: JSON.stringify({ verdict: "pass", pad: "x".repeat(300 * 1024) }) });
    const out = await fallback({ address: A }, { origin: r.origin, paymentSignature: b64(goodPayment) });
    await r.close();
    assert.notEqual(out.status, "checked");
    assert.match(out.message, /256 KB/);
  });
  test("M-R2: a large receipt is not passed through", () => {
    const n = core.normalizeResult({ verdict: "pass", reasons: [], sources: [], receipt: { blob: Array.from({ length: 20 }, () => "x".repeat(300)), more: Array.from({ length: 20 }, () => ({ a: "y".repeat(300), b: "z".repeat(300) })) } }, "/check/address");
    assert.ok(JSON.stringify(n.receipt).length <= 16 * 1024);
  });
  test("M-R3: share.url, sources[].sha256/block/excluded and subject_salt pass through", async () => {
    const rail = await startFakeRail({ checkLive: true });
    const o = await fallback({ address: ADDR.clean }, { origin: rail.origin, live: true, payer: fakePayer(), confirmUsd: 0.01 });
    await rail.close();
    assert.match(o.share_url, /^https:\/\/twin\.unykorn\.org\/check\/r\//);
    assert.equal(o.subject_salt, "ab".repeat(16));
    assert.equal(o.sources.find((s) => s.id === "ofac_sdn").sha256, "ab".repeat(32));
    assert.equal(o.sources.find((s) => s.id === "rpc:base").block, 21483300);
    assert.ok(core.formatOutcome(o).includes(o.share_url));
  });
  test("M-R4: chains and ref follow the rail exactly", () => {
    assert.deepEqual([...core.CHAINS], ["base", "ethereum", "polygon", "arbitrum", "optimism", "solana"]);
    assert.equal(core.validateInput({ address: A, chain: " Base " }, { live: true }).ok, true);
    assert.equal(core.validateInput({ address: A, chain: "bsc" }, { live: true }).ok, false);
    assert.equal(core.validateInput({ address: A, chain: "solana" }, { live: true }).ok, false, "EVM address with chain solana");
    for (const ref of ["", "caf\u00e9", "a\tb", "x".repeat(65)]) assert.equal(core.validateInput({ address: A, ref }, { live: true }).ok, false, JSON.stringify(ref));
    assert.equal(core.validateInput({ address: A, ref: "job-8812 #1" }, { live: true }).ok, true);
  });
  test("M-R4: the chain is sent lower-cased", async () => {
    const rail = await startFakeRail({ checkLive: true });
    await fallback({ address: A, chain: "Base" }, { origin: rail.origin, live: true });
    const req = rail.state.requests.find((q) => q.path === "/check/address");
    await rail.close();
    assert.equal(JSON.parse(req.body).params.chain, "base");
  });
  test("M-R5: an excluded list is named as not used", () => {
    const n = core.normalizeResult({ verdict: "pass", coverage: "partial", reasons: [], sources: [{ id: "eu_fsf", status: "stale", excluded: true }] }, "/check/address");
    assert.deepEqual(n.excluded_sources, ["eu_fsf"]);
    assert.deepEqual(n.stale_sources, []);
    assert.match(core.formatOutcome({ status: "checked", paid: true, price_usd: 0.01, ...n }), /"eu_fsf" was not used: list too old to use/);
  });
  test("M-R7: plain http is refused except for localhost", async () => {
    for (const origin of ["http://example.com", "http://twin.unykorn.org", "http://0.0.0.0"]) {
      const out = await fallback({ address: A }, { origin });
      assert.equal(out.status, "invalid_input", origin);
    }
    assert.equal((await fallback({ address: "0x12" }, { origin: "http://localhost:9" })).status, "invalid_input");
  });
  test("M-R9: user-facing text never says clear or clean", async () => {
    const texts = [];
    for (const body of [{ type: "risk", verdict: "listed", signals: [{ name: "screen:ofac_sdn_treasury", severity: "high", source: "OFAC SDN (Treasury)", status: "UNAVAILABLE", evidence: "x" }] }, { type: "risk", verdict: "low_risk", signals: [] }]) {
      const n = core.normalizeResult(body, "/risk");
      texts.push(core.formatOutcome({ status: "checked", paid: true, price_usd: 0.25, ...n }));
    }
    texts.push(core.DISCLAIMER, core.NOTICE, core.NO_MATCH_LINE);
    for (const t of texts) assert.doesNotMatch(t, /\bclear\b|\bclean\b/i, t);
  });
  test("the fake rail's notice is the core's notice", () => {
    assert.equal(NOTICE, core.NOTICE);
  });
});
