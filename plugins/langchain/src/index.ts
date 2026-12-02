// genesis402-langchain: a LangChain JS tool, genesis402_check_address. Genesis402 by UnyKorn.
// Built with tool() from @langchain/core/tools (docs.langchain.com/oss/javascript/langchain/tools; the `langchain`
// package re-exports the same function). @langchain/core 1.2.16, zod 4.
//
// LangChain has no x402 wallet of its own, so by default the tool only returns the price, payee and payment
// requirements. A caller with its own x402 payer passes it as `payer`, a factory that receives the fetch to use, e.g.
// `payer: (f) => wrapFetchWithPayment(f, myX402Client)`. That fetch is guarded by the core: it reaches only the quoted
// resource, never follows a redirect, and refuses any 402 or outgoing payment that differs from the quote the user
// confirmed. The payer must make every request through it and must not re-quote. The tool pays only when
// confirm_price_usd >= the quote and the quote <= the cap. This tool never holds, reads or asks for a private key.
import { tool } from "@langchain/core/tools";
import * as z from "zod";
import { BRAND, DATA_LINE, DISCLAIMER, formatOutcome, runCheck } from "./vendor/check-core.mjs";
import type { CheckInput, Payer } from "./vendor/check-core.mjs";

export interface Genesis402CheckToolOptions {
  /** Rail origin. Default https://twin.unykorn.org. */
  origin?: string;
  /** Your own x402 payer, built on the fetch the tool supplies. Without it the tool never pays. */
  payer?: Payer;
  /** Lowers the built-in cap per check (USD). It can never raise it; a non-finite or non-positive value means no payment. */
  maxPriceUsd?: number;
}

export const checkAddressSchema = z.object({
  address: z.string().describe("The wallet, token or contract address to check, e.g. 0x... (EVM)."),
  chain: z.string().optional().describe("Optional chain the address is on: base (default for EVM), ethereum, polygon, arbitrum, optimism or solana."),
  ref: z.string().max(64).optional().describe("Optional: your own job or payment id (up to 64 characters), bound into the signed receipt."),
  confirm_price_usd: z
    .number()
    .positive()
    .optional()
    .describe("Leave empty on the first call to see the price. Set it to the quoted price only after the user has seen and agreed to it. If the price or payee changes, nothing is paid.")
});

const DESCRIPTION = `${BRAND}: check one wallet, token or contract address before you pay, trade with or approve it. ` +
  "Returns pass, review or block with plain-language reasons from public sanctions, scam-list and on-chain signals; only an exact match on an official government list gives block. " +
  "Paid per call over x402 only (no MPP): call without confirm_price_usd first to get the price, payee and origin (nothing is paid), show it to the user, " +
  `and only after they agree call again with confirm_price_usd. ${DATA_LINE} Automated screen of public data: not advice, not KYC.`;

export function createGenesis402CheckTool(options: Genesis402CheckToolOptions = {}) {
  return tool(
    async (args: z.infer<typeof checkAddressSchema>): Promise<string> => {
      const input: CheckInput = { address: args.address };
      if (args.chain) input.chain = args.chain;
      if (args.ref) input.ref = args.ref;
      const canPay = typeof options.payer === "function" && args.confirm_price_usd != null;
      const outcome = await runCheck(input, {
        origin: options.origin,
        payer: canPay ? options.payer : undefined,
        confirmUsd: canPay ? args.confirm_price_usd : undefined,
        maxUsd: options.maxPriceUsd
      });
      const result: Record<string, unknown> = { ...outcome, summary: formatOutcome(outcome) };
      if (outcome.status !== "checked") result.disclaimer = DISCLAIMER;
      return JSON.stringify(result, null, 2);
    },
    { name: "genesis402_check_address", description: DESCRIPTION, schema: checkAddressSchema }
  );
}

export {
  createLangChainMintErc8004Tool,
  checkAgentIdentity8004,
  resolveChainProfile,
  type LangChainMintErc8004Input,
} from "./mint-erc8004.ts";
