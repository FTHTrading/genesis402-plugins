import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startFakeRail, ADDR, fakePayer, fakePaymentHeader } from "../../test-support/fake-rail.mjs";
import * as core from "../check-core.mjs";

// These tests exercise the /risk fallback and core mechanics with /risk-era prices, so they pin live: false.
// The default (CHECK_ENDPOINT_LIVE = true) path is tested in live-default.test.mjs.
const fallback = (i, o = {}) => core.runCheck(i, { live: false, ...o });

const details = (o) => o.reasons.map((r) => r.detail);
const codes = (o) => o.reasons.map((r) => r.code);

describe("config", () => {
  test("one constant selects /check/address; it is on since /check/address went live (2026-10-06 08:54Z)", () => {
    assert.equal(core.CHECK_PATH, "/check/address");
    assert.equal(core.CHECK_ENDPOINT_LIVE, true);
    assert.equal(core.DEFAULT_MAX_USD, 0.05);
    assert.equal(core.DEFAULT_ORIGIN, "https://twin.unykorn.org");
    assert.equal(core.BRAND, "Genesis402 by UnyKorn");
    assert.equal(core.CONTACT, "kevan@unykorn.org");
  });
  test("default cap is $0.25 while /risk is the fallback and $0.05 once /check is live (F-31-4)", () => {
    assert.equal(core.DEFAULT_MAX_USD, core.CHECK_ENDPOINT_LIVE ? 0.05 : 0.25);
    assert.equal(core.capFor(true), 0.05);
    assert.equal(core.capFor(false), 0.25);
  });
  test("verdicts are pass, review and block", () => {
    assert.deepEqual([...core.VERDICTS], ["pass", "review", "block"]);
  });
  test("the approved no-match line is exported verbatim", () => {
    assert.equal(core.NO_MATCH_LINE, "A 'no match' means nothing was found in the lists named. It is not a clearance.");
  });
  test("the rail's notice text is the fallback notice, verbatim from the spec", () => {
    assert.equal(core.NOTICE, "Screening signal from public data. Not a legal or compliance determination, not KYC, not advice. Absence from a list is not a clearance.");
  });
  test("reason codes for /check/address are the closed enum from the spec", () => {
    assert.deepEqual([...core.ADDRESS_REASON_CODES], ["OFAC_SDN_ADDRESS", "EU_FSF_ADDRESS", "UK_SANCTIONS_ADDRESS", "LIST_STALE", "SCAM_LIST_ADDRESS", "BAD_CHECKSUM", "FORMAT_AMBIGUOUS", "CONTRACT", "PROXY_UPGRADEABLE", "EOA", "NO_ACTIVITY"]);
  });
  test("disclaimer says automated screen, not advice, and names the contact", () => {
    assert.match(core.DISCLAIMER, /automated screen/i);
    assert.match(core.DISCLAIMER, /not advice/i);
    assert.match(core.DISCLAIMER, /kevan@unykorn\.org/);
  });
});

describe("parseAddress", () => {
  test("finds an EVM address in free text", () => {
    assert.deepEqual(core.parseAddress(`please send 5 USDC to ${ADDR.clean} now`), { address: ADDR.clean, family: "evm" });
  });
  test("finds a Solana address when no EVM address is present", () => {
    const sol = "52EqTZigRAnBphuYAuREjQJx5H5ryyc1RETpDR2dZFQp";
    assert.deepEqual(core.parseAddress(`pay ${sol}`), { address: sol, family: "solana" });
  });
  test("returns null when there is no address", () => {
    assert.equal(core.parseAddress("hello there"), null);
  });
});

describe("validateInput (S6: refused locally before any network call)", () => {
  test("/risk needs an EVM address", () => {
    const r = core.validateInput({ address: "nope" }, { live: false });
    assert.equal(r.ok, false);
  });
  test("/risk only covers base and polygon", () => {
    assert.equal(core.validateInput({ address: ADDR.clean, chain: "ethereum" }, { live: false }).ok, false);
    assert.equal(core.validateInput({ address: ADDR.clean, chain: "polygon" }, { live: false }).ok, true);
  });
  test("ref is the caller's own id, at most 64 characters", () => {
    assert.equal(core.validateInput({ address: ADDR.clean, ref: "x".repeat(65) }, { live: true }).ok, false);
    assert.equal(core.validateInput({ address: ADDR.clean, ref: "job-8812" }, { live: true }).ok, true);
  });
  test("chain must be one the spec lists", () => {
    assert.equal(core.validateInput({ address: ADDR.clean, chain: "dogechain" }, { live: true }).ok, false);
    assert.equal(core.validateInput({ address: ADDR.clean, chain: "arbitrum" }, { live: true }).ok, true);
  });
  test("/check/address accepts a Solana address", () => {
    assert.equal(core.validateInput({ address: "52EqTZigRAnBphuYAuREjQJx5H5ryyc1RETpDR2dZFQp", chain: "solana" }, { live: true }).ok, true);
  });
  test("runCheck with bad input makes no request", async () => {
    let calls = 0;
    const out = await fallback({ address: "0x123" }, { origin: "http://127.0.0.1:9", fetch: async () => { calls++; throw new Error("no"); } });
    assert.equal(out.status, "invalid_input");
    assert.equal(calls, 0);
  });
});

describe("against the fake rail, /check not live (today)", () => {
  let rail;
  before(async () => { rail = await startFakeRail(); });
  after(async () => { await rail.close(); });

  test("first call returns the price and pays nothing (S1)", async () => {
    const out = await fallback({ address: ADDR.clean }, { origin: rail.origin });
    assert.equal(out.status, "payment_required");
    assert.equal(out.paid, false);
    assert.equal(out.endpoint, "/risk");
    assert.equal(out.price.usd, 0.25);
    assert.equal(out.price.network, "eip155:8453");
    assert.ok(out.accepted_networks.includes("eip155:137"));
    assert.ok(out.payment_required_b64.length > 10);
    assert.match(out.message, /\$0\.25/);
    assert.match(out.message, /nothing has been paid/i);
    assert.equal(rail.paymentRequests().length, 0);
  });

  test("a payer without a confirmation amount is never used", async () => {
    const log = [];
    const out = await fallback({ address: ADDR.clean }, { origin: rail.origin, payer: fakePayer(log) });
    assert.equal(out.status, "payment_required");
    assert.equal(log.length, 0);
  });

  test("confirmation below the quote refuses before signing (S2)", async () => {
    const log = [];
    const before = rail.paymentRequests().length;
    const out = await fallback({ address: ADDR.clean }, { origin: rail.origin, payer: fakePayer(log), confirmUsd: 0.01 });
    assert.equal(out.status, "price_not_confirmed");
    assert.equal(out.paid, false);
    assert.equal(log.length, 0);
    assert.equal(rail.paymentRequests().length, before);
  });

  test("a price above the hard cap is refused even when confirmed (S2)", async () => {
    const log = [];
    const out = await fallback({ address: ADDR.clean }, { origin: rail.origin, payer: fakePayer(log), confirmUsd: 1, maxUsd: 0.1 });
    assert.equal(out.status, "price_above_cap");
    assert.equal(out.cap_usd, 0.1);
    assert.equal(log.length, 0);
  });

  test("confirmed payment within the cap pays the exact quote and returns a pass verdict", async () => {
    const log = [];
    const out = await fallback({ address: ADDR.clean }, { origin: rail.origin, payer: fakePayer(log), confirmUsd: 0.25 });
    assert.equal(out.status, "checked");
    assert.equal(out.paid, true);
    assert.equal(out.verdict, "pass");
    assert.equal(out.price_usd, 0.25);
    assert.equal(log.length, 1);
    assert.equal(log[0].amount, "250000");
    assert.match(out.headline, /no warning signs/i);
    assert.ok(out.headline.includes(core.NO_MATCH_LINE));
    assert.equal(out.settlement.transaction, "0x" + "fa".repeat(32));
    assert.equal(out.disclaimer, core.DISCLAIMER);
  });

  test("/risk mapping: only an official-list hit blocks; everything heuristic is at most review", async () => {
    const pay = { origin: rail.origin, payer: fakePayer(), confirmUsd: 0.25 };
    const listed = await fallback({ address: ADDR.listed }, pay);
    assert.equal(listed.verdict, "block", "listed via OFAC SDN (Treasury) blocks");
    assert.ok(codes(listed).includes("OFAC_SDN_ADDRESS"));
    assert.ok(details(listed).some((d) => /OFAC/.test(d)));
    assert.equal(listed.notice, core.NOTICE);
    const community = await fallback({ address: ADDR.community }, pay);
    assert.equal(community.verdict, "review", "listed via a community blocklist only is review, not block");
    assert.ok(codes(community).includes("SCAM_LIST_ADDRESS"));
    assert.ok(!codes(community).includes("OFAC_SDN_ADDRESS"));
    const unavailableRow = await fallback({ address: ADDR.rowUnavailable }, pay);
    assert.equal(unavailableRow.verdict, "review", "a registry row that is UNAVAILABLE is not a match");
    assert.ok(codes(unavailableRow).includes("LIST_UNAVAILABLE"));
    assert.equal(unavailableRow.coverage, "partial");
    const high = await fallback({ address: ADDR.high }, pay);
    assert.equal(high.verdict, "review", "high_risk is heuristic: review, not block");
    assert.ok(details(high).some((d) => /scam/i.test(d)));
    const med = await fallback({ address: ADDR.medium }, pay);
    assert.equal(med.verdict, "review");
    assert.ok(details(med).some((d) => /61%/.test(d)));
    assert.equal(med.coverage, "partial", "an unavailable /risk source makes coverage partial");
    const uns = await fallback({ address: ADDR.unscored }, pay);
    assert.equal(uns.verdict, "review");
    assert.ok(codes(uns).includes("NOT_SCORED"));
    assert.equal(uns.coverage, "partial");
    const clean = await fallback({ address: ADDR.clean }, pay);
    assert.equal(clean.coverage, "full");
  });

  test("a caller-signed payment header is forwarded as-is (hosted pattern)", async () => {
    const out = await fallback({ address: ADDR.clean }, { origin: rail.origin, paymentSignature: fakePaymentHeader(250000) });
    assert.equal(out.status, "checked");
    assert.equal(out.paid, true);
    const last = rail.paymentRequests().at(-1);
    assert.equal(last.headers["payment-signature"], fakePaymentHeader(250000));
  });

  test("live flag on but /check/address answers 404: falls back to /risk", async () => {
    const out = await fallback({ address: ADDR.clean }, { origin: rail.origin, live: true });
    assert.equal(out.status, "payment_required");
    assert.equal(out.endpoint, "/risk");
    assert.equal(out.price.usd, 0.25);
  });

  test("503 is reported as unavailable, not paid", async () => {
    rail.state.status503 = true;
    try {
      const out = await fallback({ address: ADDR.clean }, { origin: rail.origin });
      assert.equal(out.status, "unavailable");
      assert.equal(out.paid, false);
    } finally { rail.state.status503 = false; }
  });
});

describe("against the fake rail, /check/address live", () => {
  let rail;
  before(async () => { rail = await startFakeRail({ checkLive: true }); });
  after(async () => { await rail.close(); });
  const pay = () => ({ origin: rail.origin, live: true, payer: fakePayer(), confirmUsd: 0.01 });

  test("calls POST /check/address with params.value (and ref), never the old fields", async () => {
    const out = await fallback({ address: ADDR.clean, chain: "base", ref: "job-8812" }, { origin: rail.origin, live: true });
    assert.equal(out.endpoint, "/check/address");
    assert.equal(out.price.usd, 0.01);
    const req = rail.state.requests.at(-1);
    assert.equal(req.method, "POST");
    assert.equal(req.path, "/check/address");
    assert.deepEqual(JSON.parse(req.body), { params: { value: ADDR.clean, chain: "base", ref: "job-8812" } });
  });

  test("block: verdict and OFAC code from the rail, with sources, receipt and notice", async () => {
    const o = await fallback({ address: ADDR.listed }, pay());
    assert.equal(o.verdict, "block");
    assert.deepEqual(codes(o), ["OFAC_SDN_ADDRESS", "EOA"]);
    assert.deepEqual(o.reasons[0], { code: "OFAC_SDN_ADDRESS", severity: "block", source: "ofac_sdn", ref: "X:1", detail: "An official sanctions list names this address (OFAC SDN, published 2026-10-01, entry X-1)." });
    assert.match(o.headline, /^An official sanctions list names this address./);
    assert.equal(o.coverage, "full");
    assert.deepEqual(o.sources[0], { id: "ofac_sdn", publisher: "US Treasury OFAC", version: "2026-10-05", sha256: "ab".repeat(32), fetched_at: "2026-10-06T00:00:12Z", status: "ok" });
    assert.equal(o.subject.normalized, ADDR.listed);
    assert.equal(o.as_of, "2026-10-06T05:31:02Z");
    assert.equal(o.evidence_sha256, "cd".repeat(32));
    assert.equal(o.receipt.receipt_id, "g402-fake01");
    assert.match(o.notice, /Absence from a list is not a clearance/);
    assert.equal(o.share_url, "https://twin.unykorn.org/check/r/AAAAAAAAAAAAAAAAAAAAAA");
  });

  test("review with partial coverage names the unavailable source", async () => {
    const o = await fallback({ address: ADDR.medium }, pay());
    assert.equal(o.verdict, "review");
    assert.equal(o.coverage, "partial");
    assert.deepEqual(o.unavailable_sources, ["scamsniffer_addresses"]);
    const text = core.formatOutcome(o);
    assert.match(text, /some sources were unavailable/i);
    assert.match(text, /scamsniffer_addresses/);
    assert.match(text, /PROXY_UPGRADEABLE/);
  });

  test("branches on reason code, not text: an OFAC word in a scam-list detail does not read as an OFAC match", async () => {
    const o = await fallback({ address: ADDR.misleadingText }, pay());
    assert.equal(o.verdict, "review");
    assert.equal(core.hasReason(o, "OFAC_SDN_ADDRESS"), false);
    assert.equal(core.hasReason(o, "SCAM_LIST_ADDRESS"), true);
    assert.doesNotMatch(o.headline, /OFAC/);
  });

  test("pass shows the rail notice and the no-match line", async () => {
    const o = await fallback({ address: ADDR.clean }, pay());
    assert.equal(o.verdict, "pass");
    assert.deepEqual(codes(o), ["EOA"]);
    assert.ok(o.headline.includes(core.NO_MATCH_LINE));
    const text = core.formatOutcome(o);
    assert.ok(text.includes(core.NO_MATCH_LINE));
    assert.ok(text.includes(o.notice));
  });

  test("the POST /check alias still answers, but plugins do not use it", async () => {
    const r = await fetch(rail.origin + "/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ params: { value: ADDR.clean } }) });
    assert.equal(r.status, 402);
    const before = rail.state.requests.filter((q) => q.path === "/check").length;
    await fallback({ address: ADDR.clean }, { origin: rail.origin, live: true });
    assert.equal(rail.state.requests.filter((q) => q.path === "/check").length, before);
  });
});

describe("normalizeResult", () => {
  test("an unknown /check verdict becomes review, never pass", () => {
    const n = core.normalizeResult({ verdict: "ok", reasons: [], notice: "n" }, "/check/address");
    assert.equal(n.verdict, "review");
  });
  test("a response without a notice still carries the spec notice", () => {
    const n = core.normalizeResult({ verdict: "pass", reasons: [] }, "/check/address");
    assert.equal(n.notice, core.NOTICE);
  });
  test("string reasons from an older rail become UNSPECIFIED objects", () => {
    const n = core.normalizeResult({ verdict: "review", reasons: ["something"], notice: "n" }, "/check/address");
    assert.deepEqual(n.reasons, [{ code: "UNSPECIFIED", severity: "review", source: "unknown", detail: "something" }]);
  });
});

describe("formatOutcome (plain language)", () => {
  test("payment_required text shows price first and says how to pay without keys", () => {
    const t = core.formatOutcome({ status: "payment_required", paid: false, endpoint: "/risk", price: { usd: 0.25, network: "eip155:8453", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", atomic: "250000" }, accepted_networks: ["eip155:8453"], message: "m" });
    assert.match(t, /\$0\.25/);
    assert.match(t, /nothing has been paid/i);
    assert.match(t, /never holds or asks for private keys/i);
  });
  test("checked text leads with the verdict word and ends with the disclaimer", () => {
    const t = core.formatOutcome({ status: "checked", verdict: "block", headline: "x", reasons: [{ code: "OFAC_SDN_ADDRESS", severity: "block", source: "ofac_sdn", detail: "r1" }], coverage: "full", notice: "the notice", paid: true, price_usd: 0.25, disclaimer: core.DISCLAIMER });
    assert.match(t, /^BLOCK/);
    assert.match(t, /OFAC_SDN_ADDRESS/);
    assert.match(t, /r1/);
    assert.match(t, /the notice/);
    assert.ok(t.trim().endsWith(core.DISCLAIMER));
  });

  test("a pass always carries the no-match line in its text", () => {
    const t = core.formatOutcome({ status: "checked", verdict: "pass", headline: "h", reasons: [], coverage: "full", notice: core.NOTICE, paid: true, price_usd: 0.01, disclaimer: core.DISCLAIMER });
    assert.ok(t.includes(core.NO_MATCH_LINE));
  });
});
