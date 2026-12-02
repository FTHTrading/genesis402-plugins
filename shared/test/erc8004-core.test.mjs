import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
checkAgentIdentity8004,
combineAddressAndIdentityCheck,
sanitizeText,
} from "../erc8004-core.mjs";

const TEST_ADDR = "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97";
const OTHER_ADDR = "0x1111111111111111111111111111111111111111";

describe("shared/erc8004-core", () => {
let server;
let baseUrl;

before(async () => {
server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const addr = (url.searchParams.get("address") || "").toLowerCase();

  if (addr === TEST_ADDR.toLowerCase()) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        agentId: "1231556",
        owner: TEST_ADDR,
        label: "Genesis402\nAgent\x00Runner",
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

it("matches an ERC-8004 record and sanitizes labels", async () => {
const res = await checkAgentIdentity8004({
  address: TEST_ADDR,
  agentId: "1231556",
  chainId: 8453,
  endpoint: baseUrl,
});

assert.equal(res.ok, true);
assert.equal(res.status, "matched");
assert.equal(res.agentId, "1231556");
assert.equal(res.matchesAddress, true);
assert.deepEqual(res.reasonCodes, ["ERC8004_OWNER_MATCHED"]);
assert.equal(res.summary.includes("\n"), false);
assert.equal(res.summary.includes("\x00"), false);
assert.ok(res.summary.length <= 300);
});

it("flags a controller mismatch when owner differs from checked address", async () => {
const res = await checkAgentIdentity8004({
  address: OTHER_ADDR,
  endpoint: baseUrl,
});

assert.equal(res.ok, true);
assert.equal(res.status, "mismatch");
assert.equal(res.matchesAddress, false);
assert.deepEqual(res.reasonCodes, ["ERC8004_CONTROLLER_MISMATCH"]);
});

it("returns unregistered on 404 without spending funds", async () => {
const res = await checkAgentIdentity8004({
  address: "0x2222222222222222222222222222222222222222",
  endpoint: baseUrl,
});

assert.equal(res.ok, true);
assert.equal(res.status, "unregistered");
assert.equal(res.matchesAddress, false);
assert.deepEqual(res.reasonCodes, ["ERC8004_UNREGISTERED"]);
});

it("rejects invalid address input without calling the network", async () => {
let calls = 0;
const res = await checkAgentIdentity8004({
  address: "not-an-address",
  endpoint: baseUrl,
  fetcher: async () => {
    calls += 1;
    throw new Error("should not be called");
  },
});

assert.equal(calls, 0);
assert.equal(res.ok, false);
assert.equal(res.status, "unknown");
assert.deepEqual(res.reasonCodes, ["ERC8004_INVALID_INPUT"]);
});

it("combines address check and identity check with strict block priority", () => {
const blocked = combineAddressAndIdentityCheck({
  addressResult: { verdict: "block", reasonCodes: ["OFAC_SDN_ADDRESS"] },
  identityResult: { status: "matched", reasonCodes: ["ERC8004_OWNER_MATCHED"] },
});
assert.equal(blocked.decision, "block");
assert.equal(blocked.allowPayment, false);

const mismatched = combineAddressAndIdentityCheck({
  addressResult: { verdict: "pass", reasonCodes: [] },
  identityResult: { status: "mismatch", reasonCodes: ["ERC8004_CONTROLLER_MISMATCH"] },
});
assert.equal(mismatched.decision, "review");
assert.equal(mismatched.allowPayment, false);

const passed = combineAddressAndIdentityCheck({
  addressResult: { verdict: "pass", reasonCodes: [] },
  identityResult: { status: "unregistered", reasonCodes: ["ERC8004_UNREGISTERED"] },
  requireMatchedIdentity: false,
});
assert.equal(passed.decision, "pass");
assert.equal(passed.allowPayment, true);
});

it("enforces max length and strips control characters in sanitizeText", () => {
const out = sanitizeText("line1\r\nline2\t" + "x".repeat(400), 300);
assert.ok(out.length <= 300);
assert.equal(/\r|\n|\t/.test(out), false);
});
});
