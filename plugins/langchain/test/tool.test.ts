import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startFakeRail, ADDR, fakePayer } from "../../../test-support/fake-rail.mjs";
import { createGenesis402CheckTool } from "../src/index.ts";

describe("LangChain tool shape", () => {
  test("a structured tool named genesis402_check_address with a plain description", () => {
    const t = createGenesis402CheckTool();
    assert.equal(t.name, "genesis402_check_address");
    assert.match(t.description, /before/i);
    assert.match(t.description, /price/i);
    assert.match(t.description, /not advice/i);
    assert.match(t.description, /pass, review or block/);
  });
  test("schema rejects a ref longer than 64 characters before any call", async () => {
    const t = createGenesis402CheckTool({ origin: "http://127.0.0.1:9" });
    await assert.rejects(() => t.invoke({ address: ADDR.clean, ref: "x".repeat(65) } as any));
  });
});

describe("invoke against the fake rail", () => {
  let rail: Awaited<ReturnType<typeof startFakeRail>>;
  before(async () => { rail = await startFakeRail({ checkLive: true }); });
  after(async () => { await rail.close(); });

  test("first call returns the price and pays nothing", async () => {
    const out = JSON.parse(await createGenesis402CheckTool({ origin: rail.origin }).invoke({ address: ADDR.clean }));
    assert.equal(out.status, "payment_required");
    assert.equal(out.price.usd, 0.01);
    assert.match(out.summary, /Nothing has been paid/);
    assert.equal(rail.paymentRequests().length, 0);
  });
  test("a confirmed price with no payer configured still pays nothing", async () => {
    const out = JSON.parse(await createGenesis402CheckTool({ origin: rail.origin }).invoke({ address: ADDR.clean, confirm_price_usd: 0.01 }));
    assert.equal(out.status, "payment_required");
    assert.equal(rail.paymentRequests().length, 0);
  });
  test("with the caller's own x402 payer and a confirmed price, returns the verdict", async () => {
    const log: unknown[] = [];
    const out = JSON.parse(await createGenesis402CheckTool({ origin: rail.origin, payer: fakePayer(log) }).invoke({ address: ADDR.medium, confirm_price_usd: 0.01 }));
    assert.equal(out.status, "checked");
    assert.equal(out.verdict, "review");
    assert.equal(log.length, 1);
    assert.match(out.summary, /^REVIEW/);
    assert.match(out.summary, /Absence from a list is not a clearance/);
    assert.match(out.summary, /some sources were unavailable/i);
  });
  test("cap below the quote refuses before paying", async () => {
    const log: unknown[] = [];
    const out = JSON.parse(await createGenesis402CheckTool({ origin: rail.origin, payer: fakePayer(log), maxPriceUsd: 0.005 }).invoke({ address: ADDR.clean, confirm_price_usd: 0.01 }));
    assert.equal(out.status, "price_above_cap");
    assert.equal(log.length, 0);
  });
  test("bad address: invalid_input and no request", async () => {
    const before = rail.state.requests.length;
    const out = JSON.parse(await createGenesis402CheckTool({ origin: rail.origin }).invoke({ address: "nope" }));
    assert.equal(out.status, "invalid_input");
    assert.equal(rail.state.requests.length, before);
  });
});
