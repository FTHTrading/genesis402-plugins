import {
  mintAgent8004OneClick,
  checkAgentIdentity8004,
  resolveChainProfile,
  type OneClickMintIntent,
  type OneClickMintExecutorResult,
  type OneClickMintResult,
} from "./vendor/erc8004-core.mjs";

export interface LangChainMintErc8004Input {
  ownerAddress: string;
  chain?: string;
  label?: string;
  uri?: string;
  mintFeeAtomic?: string;
  maxFeeAtomic?: string;
}

export function createLangChainMintErc8004Tool(
  mintExecutor?: (intent: OneClickMintIntent) => Promise<OneClickMintExecutorResult>,
) {
  return {
    name: "genesis402_mint_erc8004_agent",
    description:
      "Prepare or submit a 1-click ERC-8004 agent registration across Base, Polygon, Solana, Stellar, or XRPL with integer atomic fee caps and g402-receipt-v1 receipt output.",
    func: async (input: LangChainMintErc8004Input): Promise<OneClickMintResult> => {
      return mintAgent8004OneClick({
        ownerAddress: input.ownerAddress,
        chain: input.chain ?? "base",
        label: input.label,
        uri: input.uri,
        mintFeeAtomic: input.mintFeeAtomic ?? "0",
        maxFeeAtomic: input.maxFeeAtomic,
        mintExecutor,
      });
    },
  };
}

export { checkAgentIdentity8004, resolveChainProfile };
