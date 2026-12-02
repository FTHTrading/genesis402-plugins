import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
createPayReceipt,
verifyPayReceipt,
sumAtomicAmounts,
} from "../receipt-core.mjs";

describe("shared/receipt-core", () => {
it("builds and accepts a multi-item batch receipt with exact integer totals", () => {
const created = createPayReceipt({
  network: "stellar:testnet",
  asset: "CCZWFZVVN24I2L5H44JOGPDLSQHDPB4EMCKYBKEZ6JISBN5NH2OTX6AT",
  payer: "GABU6RIBNMRZ4CFCZYYQ6RUMJX2O4E3R7C3TCXHIXFA6BAURK6Z2JMX4",
  payTo: "GCNAHXKZ4PD7GGE76BXJWV3ZOBDD6OPTC2TR2R3YZ4CX3XR427YQP2IH",
  nonce: "batch-nonce-001",
  txHash: "1a19522d5826717100e8c4752435bfb410a4db3e55d3c42d874c4d7bc25e806f",
  issuedAt: "2026-12-02T13:00:00.000Z",
  items: [
    { id: "call-1", to: "GCNAHXKZ4PD7GGE76BXJWV3ZOBDD6OPTC2TR2R3YZ4CX3XR427YQP2IH", amount: "100000" },
    { id: "call-2", to: "GCNAHXKZ4PD7GGE76BXJWV3ZOBDD6OPTC2TR2R3YZ4CX3XR427YQP2IH", amount: "250000" },
  ],
});

assert.equal(created.ok, true);
assert.equal(created.receipt.totalAmount, "350000");
assert.equal(created.receipt.items.length, 2);

const check = verifyPayReceipt(created.receipt);
assert.equal(check.valid, true);
assert.equal(check.totalAmount, "350000");
assert.equal(check.itemCount, 2);
});

it("rejects a receipt when item amount or totalAmount is tampered with", () => {
const created = createPayReceipt({
  network: "eip155:8453",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  payer: "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97",
  payTo: "0x1111111111111111111111111111111111111111",
  amount: "10000",
  issuedAt: "2026-12-02T13:05:00.000Z",
});

assert.equal(created.ok, true);
const tampered = { ...created.receipt, totalAmount: "999999" };
const check = verifyPayReceipt(tampered);
assert.equal(check.valid, false);
assert.equal(check.reason, "total_amount_mismatch");
});

it("rejects non-integer or decimal amounts", () => {
assert.equal(sumAtomicAmounts(["10000", "0.01"]), null);
const bad = createPayReceipt({
  network: "stellar:testnet",
  asset: "USDC",
  payer: "GABU6RIBNMRZ4CFCZYYQ6RUMJX2O4E3R7C3TCXHIXFA6BAURK6Z2JMX4",
  payTo: "GCNAHXKZ4PD7GGE76BXJWV3ZOBDD6OPTC2TR2R3YZ4CX3XR427YQP2IH",
  amount: "12.34",
  issuedAt: "2026-12-02T13:10:00.000Z",
});
assert.equal(bad.ok, false);
});
});
