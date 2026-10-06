import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { EvmWalletProvider, type Network } from "@coinbase/agentkit";
import { startFakeRail, ADDR, fakePayer } from "../../../test-support/fake-rail.mjs";
import { genesis402ActionProvider, Genesis402ActionProvider, CheckAddressSchema } from "../src/index.ts";

// A wallet that can sign but holds no real key: signTypedData returns a fixed dummy signature and records the call.
class FakeBaseWallet extends EvmWalletProvider {
  signCalls: unknown[] = [];
  network: Network;
  constructor(networkId = "base-mainnet") { super(); this.network = { protocolFamily: "evm", networkId, chainId: networkId === "base-mainnet" ? "8453" : "137" }; }
  getAddress() { return "0x9999999999999999999999999999999999999999"; }
  getNetwork() { return this.network; }
  getName() { return "fake_wallet"; }
  toSigner() {
    return { address: this.getAddress() as `0x${string}`, signTypedData: async (args: unknown) => { this.signCalls.push(args); return ("0x" + "11".repeat(65)) as `0x${string}`; } };
  }
  async readContract(): Promise<unknown> { throw new Error("readContract not available in the fake wallet"); }
}

const parse = (s: string) => JSON.parse(s);
const actionOf = (p: Genesis402ActionProvider, w: FakeBaseWallet) => {
  const actions = p.getActions(w);
  assert.equal(actions.length, 1);
  return actions[0];
};

describe("AgentKit ActionProvider shape", () => {
  test("exposes one action, check_address, prefixed by the class name as AgentKit does", () => {
    const a = actionOf(genesis402ActionProvider(), new FakeBaseWallet());
    assert.equal(a.name, "Genesis402ActionProvider_check_address");
    assert.match(a.description, /before/i);
    assert.match(a.description, /price/i);
    assert.match(a.description, /not advice/i);
  });
  test("schema takes only address, chain, ref and a confirmed price: no key fields", () => {
    assert.deepEqual(Object.keys(CheckAddressSchema.shape).sort(), ["address", "chain", "confirm_price_usd", "ref"]);
  });
  test("the description names the verdicts (cap follows the core: $0.05 now /check/address is live)", () => {
    assert.match(actionOf(genesis402ActionProvider(), new FakeBaseWallet()).description, /pass, review or block/);
  });
  test("supports EVM and Solana networks for quoting", () => {
    const p = genesis402ActionProvider();
    assert.equal(p.supportsNetwork({ protocolFamily: "evm", networkId: "base-mainnet" }), true);
    assert.equal(p.supportsNetwork({ protocolFamily: "svm", networkId: "solana-mainnet" }), true);
    assert.equal(p.supportsNetwork({ protocolFamily: "bitcoin" }), false);
  });
});

describe("against the fake rail", () => {
  let rail: Awaited<ReturnType<typeof startFakeRail>>;
  before(async () => { rail = await startFakeRail({ checkLive: true }); });
  after(async () => { await rail.close(); });

  test("first call shows the price and signs nothing (S1)", async () => {
    const w = new FakeBaseWallet();
    const out = parse(await actionOf(genesis402ActionProvider({ origin: rail.origin }), w).invoke({ address: ADDR.clean }));
    assert.equal(out.status, "payment_required");
    assert.equal(out.price.usd, 0.01);
    assert.match(out.summary, /Nothing has been paid/);
    assert.equal(w.signCalls.length, 0);
    assert.equal(rail.paymentRequests().length, 0);
  });

  test("bad input is refused before any request (S6)", async () => {
    const before = rail.state.requests.length;
    const out = parse(await actionOf(genesis402ActionProvider({ origin: rail.origin }), new FakeBaseWallet()).invoke({ address: "0x12" }));
    assert.equal(out.status, "invalid_input");
    assert.equal(rail.state.requests.length, before);
  });

  test("confirmed price pays through an injected payer built from the wallet provider", async () => {
    const w = new FakeBaseWallet();
    const seen: Array<{ wallet: unknown; cap: number; atomic: string }> = [];
    const p = genesis402ActionProvider({ origin: rail.origin, paidFetchFactory: async (wallet, ctx) => { seen.push({ wallet, cap: ctx.capUsd, atomic: ctx.quote.atomic }); return fakePayer()(ctx.fetch); } });
    const out = parse(await actionOf(p, w).invoke({ address: ADDR.high, confirm_price_usd: 0.01 }));
    assert.equal(out.status, "checked");
    assert.equal(out.verdict, "review", "a community scam-list hit is review, not block");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].wallet, w);
    assert.equal(seen[0].cap, 0.01);
    assert.equal(seen[0].atomic, "10000", "the payer is built for the exact quote");
    assert.match(out.summary, /^REVIEW/);
    assert.match(out.summary, /Absence from a list is not a clearance/);
    assert.ok(out.reasons.every((r: any) => typeof r.code === "string"));
  });

  test("real @x402/fetch client with the AgentKit signer pattern pays the exact quote (S4)", async () => {
    const w = new FakeBaseWallet();
    const before = rail.paymentRequests().length;
    const out = parse(await actionOf(genesis402ActionProvider({ origin: rail.origin }), w).invoke({ address: ADDR.clean, confirm_price_usd: 0.01 }));
    assert.equal(out.status, "checked", JSON.stringify(out));
    assert.equal(out.verdict, "pass");
    assert.match(out.summary, /A 'no match' means nothing was found in the lists named. It is not a clearance./);
    assert.equal(w.signCalls.length, 1);
    const pays = rail.paymentRequests().slice(before);
    assert.equal(pays.length, 1);
    assert.equal(String(pays[0].payment.accepted.amount), "10000");
    assert.equal(pays[0].payment.accepted.network, "eip155:8453");
  });

  test("confirmed price above the configured cap is refused before signing (S2)", async () => {
    const w = new FakeBaseWallet();
    const out = parse(await actionOf(genesis402ActionProvider({ origin: rail.origin, maxPriceUsd: 0.005 }), w).invoke({ address: ADDR.clean, confirm_price_usd: 0.01 }));
    assert.equal(out.status, "price_above_cap");
    assert.equal(w.signCalls.length, 0);
  });

  test("confirmation below the quote is refused before signing (S2)", async () => {
    const w = new FakeBaseWallet();
    const out = parse(await actionOf(genesis402ActionProvider({ origin: rail.origin }), w).invoke({ address: ADDR.clean, confirm_price_usd: 0.005 }));
    assert.equal(out.status, "price_not_confirmed");
    assert.equal(w.signCalls.length, 0);
  });

  test("wallet on a network this provider cannot pay from: price and requirements only", async () => {
    const w = new FakeBaseWallet("polygon-mainnet");
    const out = parse(await actionOf(genesis402ActionProvider({ origin: rail.origin }), w).invoke({ address: ADDR.clean, confirm_price_usd: 0.01 }));
    assert.equal(out.status, "payment_required");
    assert.match(out.note, /Base mainnet/);
    assert.equal(w.signCalls.length, 0);
  });
});

describe("price rises between quote and payment (S3)", () => {
  let rail: Awaited<ReturnType<typeof startFakeRail>>;
  before(async () => { rail = await startFakeRail({ checkLive: true, priceOnPay: 0.02 }); });
  after(async () => { await rail.close(); });

  test("the x402 spend control refuses the higher price and nothing is signed", async () => {
    const w = new FakeBaseWallet();
    const out = parse(await actionOf(genesis402ActionProvider({ origin: rail.origin }), w).invoke({ address: ADDR.clean, confirm_price_usd: 0.01 }));
    assert.notEqual(out.status, "checked");
    assert.equal(out.paid, false);
    assert.equal(w.signCalls.length, 0);
    assert.equal(rail.paymentRequests().length, 0);
  });
});
