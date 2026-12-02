import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createLangChainMintErc8004Tool } from "../src/mint-erc8004.ts";

const OWNER = "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97";

describe("langchain genesis402_mint_erc8004_agent tool", () => {
  it("executes 1-click ERC-8004 minting on Base and emits a g402-receipt-v1 receipt", async () => {
    const tool = createLangChainMintErc8004Tool(async () => ({
      ok: true,
      agentId: "5101",
      txHash: "1a19522d5826717100e8c4752435bfb410a4db3e55d3c42d874c4d7bc25e806f",
      registryAddress: OWNER,
    }));

    const res = await tool.func({
      ownerAddress: OWNER,
      chain: "base",
      label: "LangChain Agent",
      mintFeeAtomic: "15000",
      maxFeeAtomic: "50000",
    });

    assert.equal(res.ok, true);
    assert.equal(res.agentId, "5101");
    assert.equal(res.intent?.chain, "base");
    assert.equal(res.receipt?.totalAmount, "15000");
  });
});
