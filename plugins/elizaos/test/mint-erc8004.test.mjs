import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElizaMintErc8004Action } from "../src/mint-erc8004.ts";

const OWNER = "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97";

describe("elizaos MINT_ERC8004_AGENT action", () => {
  it("executes 1-click ERC-8004 minting on Base and invokes callback with receipt", async () => {
    const action = createElizaMintErc8004Action(async () => ({
      ok: true,
      agentId: "4202",
      txHash: "2b29522d5826717100e8c4752435bfb410a4db3e55d3c42d874c4d7bc25e806f",
      registryAddress: OWNER,
    }));

    let callbackPayload = null;
    const res = await action.handler(
      {},
      { content: { ownerAddress: OWNER, chain: "base", mintFeeAtomic: "5000" } },
      {},
      {},
      async (payload) => {
        callbackPayload = payload;
      },
    );

    assert.equal(res.ok, true);
    assert.equal(res.agentId, "4202");
    assert.equal(callbackPayload?.data?.receipt?.totalAmount, "5000");
  });
});
