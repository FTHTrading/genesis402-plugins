// The default path since /check/address went live (2026-10-06 08:54Z, rail release 1006c): CHECK_ENDPOINT_LIVE = true,
// $0.01 per check, built-in cap $0.05. No `live` option is passed anywhere in this file. Fake rails on 127.0.0.1 only.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as core from "../check-core.mjs";
import { startFakeRail, ADDR, fakePayer, fakePaymentHeader } from "../../test-support/fake-rail.mjs";

test("by default the core calls POST /check/address with params.value and quotes $0.01", async () => {
  const rail = await startFakeRail({ checkLive: true });
  const out = await core.runCheck({ address: ADDR.clean }, { origin: rail.origin });
  await rail.close();
  assert.equal(out.status, "payment_required");
  assert.equal(out.endpoint, "/check/address");
  assert.equal(out.price.usd, 0.01);
  assert.equal(out.price.atomic, "10000");
  assert.equal(rail.state.requests.filter((r) => r.path === "/risk").length, 0);
});

test("by default a confirmed $0.01 check is paid and returns the rail's verdict", async () => {
  const rail = await startFakeRail({ checkLive: true });
  const log = [];
  const out = await core.runCheck({ address: ADDR.euListed }, { origin: rail.origin, payer: fakePayer(log), confirmUsd: 0.01 });
  await rail.close();
  assert.equal(out.status, "checked");
  assert.equal(out.verdict, "block");
  assert.deepEqual(log.map((l) => l.amount), ["10000"]);
});

test("by default the cap is $0.05: the $0.25 /risk fallback can be quoted but never paid", async () => {
  const rail = await startFakeRail({ checkLive: false });
  const log = [];
  const quote = await core.runCheck({ address: ADDR.clean }, { origin: rail.origin });
  const paid = await core.runCheck({ address: ADDR.clean }, { origin: rail.origin, payer: fakePayer(log), confirmUsd: 0.25 });
  const signed = await core.runCheck({ address: ADDR.clean }, { origin: rail.origin, paymentSignature: fakePaymentHeader(250000) });
  await rail.close();
  assert.equal(quote.endpoint, "/risk");
  assert.equal(quote.price.usd, 0.25);
  assert.equal(paid.status, "price_above_cap");
  assert.equal(paid.cap_usd, 0.05);
  assert.equal(signed.status, "price_above_cap");
  assert.equal(log.length, 0);
  assert.equal(rail.paymentRequests().length, 0);
});

test("by default config can still only lower the cap", () => {
  assert.equal(core.effectiveCap(undefined), 0.05);
  assert.equal(core.effectiveCap(1), 0.05);
  assert.equal(core.effectiveCap(0.02), 0.02);
});
