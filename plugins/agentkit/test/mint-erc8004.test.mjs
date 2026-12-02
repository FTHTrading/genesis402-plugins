import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createMintErc8004Action } from "../src/mint-erc8004.ts";

const OWNER = "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97";

describe("agentkit mint_erc8004_agent action", () => {
  it("prepares and submits a 1-click ERC-8004 mint across chains with a g402-receipt-v1 receipt", async () => {
    const action = createMintErc8004Action(async () => ({
      ok: true,
      agentId: "4201",
      txHash: "1a19522d5826717100e8c4752435bfb410a4db3e55d3c42d874c4d7bc25e806f",
      registryAddress: OWNER,
    }));

    const res = await action.invoke({
      ownerAddress: OWNER,
      chain: "polygon",
      label: "AgentKit Multi-Chain Runner",
      mintFeeAtomic: "10000",
      maxFeeAtomic: "25000",
    });

    assert.equal(res.ok, true);
    assert.equal(res.agentId, "4201");
    assert.equal(res.intent?.chain, "polygon");
    assert.equal(res.receipt?.totalAmount, "10000");
  });
});
