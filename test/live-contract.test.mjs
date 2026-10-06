// Opt-in live contract test against the real rail. Skipped unless G402_LIVE_CONTRACT=1.
// It makes ONLY free requests and never sends a payment header or signs anything:
//   GET  /.well-known/x402                      (the check-address entry, its input and output schema)
//   POST /check/address, valid address, unpaid  (must be 402: exactly 10000 atomic USDC on Base, exact scheme)
//   POST /check/address, bad address, unpaid    (must be 400)
//   GET  /check/address with an unknown key      (must be 400)
// It also runs the plugins' own quote parsing, lane matching, x402-only filtering (MPP removed) and cap logic on the
// real served 402, using unpaid requests only. Origin: G402_LIVE_ORIGIN, default https://twin.unykorn.org.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import * as core from "../shared/check-core.mjs";

const LIVE = process.env.G402_LIVE_CONTRACT === "1";
const ORIGIN = (process.env.G402_LIVE_ORIGIN || "https://twin.unykorn.org").replace(/\/$/, "");
const ADDRESS = "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97";   // the spec's example input (section 2.1)
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const log = (...a) => console.log("[live]", ...a);

/** Every request in this file goes through here: no payment header can be added, redirects are not followed. */
async function free(method, path, body) {
  const init = { method, redirect: "manual", headers: { accept: "application/json" } };
  if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
  for (const h of Object.keys(init.headers)) assert.ok(!/payment|authorization/i.test(h), "no payment header is ever sent");
  const res = await fetch(ORIGIN + path, init);
  let json = null; try { json = await res.clone().json(); } catch { /* not JSON */ }
  log(method, path, "->", res.status);
  return { res, json };
}

/** A payer that must never be used: these tests only make unpaid requests. */
const neverPay = () => { throw new Error("a payer was invoked; this live test must never pay"); };

describe("live /check/address contract (G402_LIVE_CONTRACT=1)", { skip: LIVE ? false : "set G402_LIVE_CONTRACT=1 to run against the live rail (free requests only)" }, () => {
  test("GET /.well-known/x402 lists check-address with its price and schemas", async () => {
    const { res, json } = await free("GET", "/.well-known/x402");
    assert.equal(res.status, 200);
    const svc = (json.services || []).find((s) => s.name === "check-address");
    assert.ok(svc, "check-address is in the manifest");
    log("check-address entry:", JSON.stringify({ endpoint: svc.endpoint, price: svc.price, input_required: svc.input_schema && svc.input_schema.required, input_props: svc.input_schema && Object.keys(svc.input_schema.properties || {}), output_schema: !!svc.output_schema }));
    assert.equal(new URL(svc.endpoint).pathname, "/check/address");
    assert.equal(Number(svc.price && (svc.price.usd ?? svc.price)), 0.01);
    assert.ok(svc.input_schema, "input schema present");
    assert.ok(svc.output_schema, "output schema present");
  });

  test("unpaid POST /check/address answers 402 for exactly 10000 atomic USDC on Base (exact)", async () => {
    const { res, json } = await free("POST", "/check/address", { params: { value: ADDRESS, chain: "base" } });
    assert.equal(res.status, 402);
    const challenge = core.decodeChallenge(res.headers.get("payment-required"), json);
    assert.ok(challenge, "x402 v2 challenge decodes");
    const base = challenge.accepts.find((a) => a.network === "eip155:8453" && String(a.asset).toLowerCase() === BASE_USDC);
    log("402 lanes:", JSON.stringify(challenge.accepts.map((a) => ({ scheme: a.scheme, network: a.network, amount: a.amount ?? a.maxAmountRequired, payTo: a.payTo }))));
    log("www-authenticate present:", !!res.headers.get("www-authenticate"), (res.headers.get("www-authenticate") || "").slice(0, 60));
    assert.ok(base, "a Base USDC lane is offered");
    assert.equal(base.scheme, "exact");
    assert.equal(String(base.amount ?? base.maxAmountRequired), "10000");
    const q = core.quoteFrom(challenge);
    assert.equal(q.atomic, "10000");
    assert.equal(q.usd, 0.01);
    assert.equal(q.network, "eip155:8453");
    assert.equal(q.pay_to, base.payTo, "the payTo the plugin shows is the served payTo");
    assert.ok(core.laneMatches(base, q), "accepts filtering keeps the served Base lane");
  });

  test("the plugins' own quote path on the real 402: price, payTo and origin shown, nothing paid", async () => {
    const out = await core.runCheck({ address: ADDRESS, chain: "base" }, { origin: ORIGIN });
    log("plugin quote:", JSON.stringify({ status: out.status, endpoint: out.endpoint, price: out.price }));
    assert.equal(out.status, "payment_required");
    assert.equal(out.endpoint, "/check/address");
    assert.equal(out.price.atomic, "10000");
    assert.ok(out.message.includes(out.price.pay_to) && out.message.includes(ORIGIN));
    assert.equal(out.paid, false);
  });

  test("cap logic on the real quote: under the $0.05 cap, refused above a lower config cap or a lower confirmation", async () => {
    assert.ok(0.01 <= core.effectiveCap(undefined));
    const lowCap = await core.runCheck({ address: ADDRESS }, { origin: ORIGIN, payer: neverPay, confirmUsd: 0.01, maxUsd: 0.005 });
    const lowConfirm = await core.runCheck({ address: ADDRESS }, { origin: ORIGIN, payer: neverPay, confirmUsd: 0.001 });
    log("cap checks:", lowCap.status, lowConfirm.status);
    assert.equal(lowCap.status, "price_above_cap");
    assert.equal(lowConfirm.status, "price_not_confirmed");
  });

  test("x402-only filtering on the real 402: the guarded fetch hands the payer no MPP challenge", async () => {
    const q = (await core.runCheck({ address: ADDRESS }, { origin: ORIGIN })).price;
    const g = core.guardedFetchFor(ORIGIN, "/check/address", q);
    const res = await g.fetch(ORIGIN + "/check/address", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ params: { value: ADDRESS } }) });
    log("guarded 402:", res.status, "www-authenticate after filtering:", res.headers.get("www-authenticate"));
    assert.equal(res.status, 402);
    assert.equal(res.headers.get("www-authenticate"), null);
    assert.equal(g.tripped, null, "the served lanes include the quote");
    assert.equal(g.paymentSent, false);
  });

  test("unpaid POST with a bad address answers 400", async () => {
    const { res, json } = await free("POST", "/check/address", { params: { value: "0x123" } });
    log("bad address:", res.status, json && json.error);
    assert.equal(res.status, 400);
  });

  test("GET /check/address with an unknown key answers 400", async () => {
    const { res, json } = await free("GET", `/check/address?value=${ADDRESS}&bogus=1`);
    log("unknown key:", res.status, json && json.error);
    assert.equal(res.status, 400);
  });
});
