import {
  mintAgent8004OneClick,
  checkAgentIdentity8004,
  resolveChainProfile,
  type OneClickMintIntent,
  type OneClickMintExecutorResult,
  type OneClickMintResult,
} from "./vendor/erc8004-core.mjs";

export interface ElizaMintErc8004Params {
  ownerAddress: string;
  chain?: string;
  label?: string;
  uri?: string;
  mintFeeAtomic?: string;
  maxFeeAtomic?: string;
}

export function createElizaMintErc8004Action(
  mintExecutor?: (intent: OneClickMintIntent) => Promise<OneClickMintExecutorResult>,
) {
  return {
    name: "MINT_ERC8004_AGENT",
    similes: ["REGISTER_ERC8004_AGENT", "MINT_AGENT_8004", "ONE_CLICK_MINT_8004"],
    description:
      "Prepare or submit a 1-click ERC-8004 agent registration across Base, Polygon, Solana, Stellar, or XRPL with integer fee caps and g402-receipt-v1 receipt output.",
    validate: async (_runtime: unknown, message: { content?: Record<string, unknown> }) => {
      const addr = message?.content?.ownerAddress;
      return typeof addr === "string" && addr.trim().length > 0;
    },
    handler: async (
      _runtime: unknown,
      message: { content?: Partial<ElizaMintErc8004Params> },
      _state?: unknown,
      _options?: unknown,
      callback?: (payload: { text: string; data: OneClickMintResult }) => Promise<unknown>,
    ): Promise<OneClickMintResult> => {
      const content = message?.content ?? {};
      const result = await mintAgent8004OneClick({
        ownerAddress: String(content.ownerAddress ?? ""),
        chain: content.chain ?? "base",
        label: content.label,
        uri: content.uri,
        mintFeeAtomic: content.mintFeeAtomic ?? "0",
        maxFeeAtomic: content.maxFeeAtomic,
        mintExecutor,
      });
      if (typeof callback === "function") {
        await callback({
          text: result.ok
            ? `ERC-8004 1-click mint ${result.submitted ? "submitted" : "prepared"} on ${result.intent?.chain ?? "base"}.`
            : `ERC-8004 1-click mint failed: ${result.error ?? "invalid_input"}.`,
          data: result,
        });
      }
      return result;
    },
  };
}

export { checkAgentIdentity8004, resolveChainProfile };
