import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
checkAgentIdentity8004,
combineAddressAndIdentityCheck,
mintAgent8004OneClick,
resolveChainProfile,
sanitizeText,
} from "../erc8004-core.mjs";

const TEST_ADDR = "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97";
const OTHER_ADDR = "0x1111111111111111111111111111111111111111";

describe("shared/erc8004-core multi-chain and 1-click minting", () => {
let server;
let baseUrl;

before(async () => {
server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const addr = (url.searchParams.get("address") || "").toLowerCase();
  const chain = url.searchParams.get("chain") || "base";

  if (addr === TEST_ADDR.toLowerCase()) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        agentId: "1231556",
        owner: TEST_ADDR,
        label: `Genesis402\n${chain}\x00Agent`,
      }),
    );
    return;
  }

  if (addr === OTHER_ADDR.toLowerCase()) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        agentId: "1231557",
        owner: TEST_ADDR,
      }),
    );
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ registered: false }));
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
baseUrl = `http://127.0.0.1:${port}/erc8004`;
});

after(async () => {
if (server) {
  await new Promise((resolve) => server.close(resolve));
}
});

it("resolves multi-chain profiles across base, polygon, solana, stellar, and xrpl", () => {
assert.equal(resolveChainProfile("polygon")?.chainId, 137);
assert.equal(resolveChainProfile("solana")?.network, "solana:mainnet");
assert.equal(resolveChainProfile("stellar:testnet")?.network, "stellar:testnet");
assert.equal(resolveChainProfile("xrpl")?.network, "xrpl:mainnet");
assert.equal(resolveChainProfile("unknown-chain"), null);
});

it("matches an ERC-8004 record on a selected chain and sanitizes labels", async () => {
const res = await checkAgentIdentity8004({
  address: TEST_ADDR,
  agentId: "1231556",
  chain: "polygon",
  endpoint: baseUrl,
});

assert.equal(res.ok, true);
assert.equal(res.status, "matched");
assert.equal(res.chain, "polygon");
assert.equal(res.chainId, 137);
assert.equal(res.agentId, "1231556");
assert.equal(res.matchesAddress, true);
assert.deepEqual(res.reasonCodes, ["ERC8004_OWNER_MATCHED"]);
assert.equal(res.summary.includes("\n"), false);
assert.equal(res.summary.includes("\x00"), false);
});

it("executes a 1-click mint across chains and emits a receipt", async () => {
const minted = await mintAgent8004OneClick({
  ownerAddress: TEST_ADDR,
  chain: "polygon",
  label: "Polygon Runner",
  mintFeeAtomic: "10000",
  maxFeeAtomic: "50000",
  mintExecutor: async (intent) => ({
    ok: true,
    agentId: "9001",
    txHash: "1a19522d5826717100e8c4752435bfb410a4db3e55d3c42d874c4d7bc25e806f",
    registryAddress: TEST_ADDR,
  }),
});

assert.equal(minted.ok, true);
assert.equal(minted.agentId, "9001");
assert.equal(minted.intent.chain, "polygon");
assert.equal(minted.intent.chainId, 137);
assert.equal(minted.receipt.totalAmount, "10000");

const overCap = await mintAgent8004OneClick({
  ownerAddress: TEST_ADDR,
  chain: "base",
  mintFeeAtomic: "100000",
  maxFeeAtomic: "50000",
});
assert.equal(overCap.ok, false);
assert.equal(overCap.error, "mint_fee_exceeds_cap");
});

it("flags a controller mismatch when owner differs from checked address", async () => {
const res = await checkAgentIdentity8004({
  address: OTHER_ADDR,
  chain: "base",
  endpoint: baseUrl,
});

assert.equal(res.ok, true);
assert.equal(res.status, "mismatch");
assert.equal(res.matchesAddress, false);
assert.deepEqual(res.reasonCodes, ["ERC8004_CONTROLLER_MISMATCH"]);
});

it("combines address check and identity check with strict block priority", () => {
const blocked = combineAddressAndIdentityCheck({
  addressResult: { verdict: "block", reasonCodes: ["OFAC_SDN_ADDRESS"] },
  identityResult: { status: "matched", reasonCodes: ["ERC8004_OWNER_MATCHED"] },
});
assert.equal(blocked.decision, "block");
assert.equal(blocked.allowPayment, false);
});

it("enforces max length and strips control characters in sanitizeText", () => {
const out = sanitizeText("line1\r\nline2\t" + "x".repeat(400), 300);
assert.ok(out.length <= 300);
assert.equal(/\r|\n|\t/.test(out), false);
});
});
