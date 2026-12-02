import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createOpenClawMintErc8004Skill } from "../src/mint-erc8004.ts";

const OWNER = "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97";

describe("openclaw erc8004_mint_one_click skill", () => {
  it("executes 1-click ERC-8004 minting on Polygon and emits a g402-receipt-v1 receipt", async () => {
    const skill = createOpenClawMintErc8004Skill(async () => ({
      ok: true,
      agentId: "5102",
      txHash: "2b29522d5826717100e8c4752435bfb410a4db3e55d3c42d874c4d7bc25e806f",
      registryAddress: OWNER,
    }));

    const res = await skill.run({
      ownerAddress: OWNER,
      chain: "polygon",
      label: "OpenClaw Agent",
      mintFeeAtomic: "20000",
      maxFeeAtomic: "50000",
    });

    assert.equal(res.ok, true);
    assert.equal(res.agentId, "5102");
    assert.equal(res.intent?.chain, "polygon");
    assert.equal(res.receipt?.totalAmount, "20000");
  });
});
