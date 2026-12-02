// genesis402-agentkit: Coinbase AgentKit action provider, action check_address. Genesis402 by UnyKorn.
// Built to AgentKit's documented ActionProvider / CreateAction interface (github.com/coinbase/agentkit,
// typescript/agentkit/src/action-providers, read 2026-10-06; npm @coinbase/agentkit 0.10.4).
//
// Payment follows AgentKit's own x402 pattern (x402ActionProvider.createX402Client): the wallet provider's
// toSigner() plus readContract becomes the signer for an @x402/fetch client. On top of that:
//   - the first call never pays: it returns the rail's price, payee and origin;
//   - payment happens only when confirm_price_usd >= the quote and the quote <= the cap (min of the built-in cap and
//     maxPriceUsd; maxPriceUsd can only lower it, and a malformed value means no payment);
//   - the payment is pinned to the quote the user confirmed: the x402 client runs on the core's guarded fetch (quoted
//     resource only, no redirects), an x402 client policy keeps only the lane equal to the quote (amount, asset, payTo,
//     network), and the client's spend control is set to the quoted amount.
// This provider never holds, reads or asks for a private key. Signing stays inside the AgentKit wallet provider.
import "reflect-metadata";
import { z } from "zod";
import { ActionProvider, CreateAction, EvmWalletProvider, WalletProvider } from "@coinbase/agentkit";
import type { Network } from "@coinbase/agentkit";
import { BRAND, DATA_LINE, DISCLAIMER, formatOutcome, laneMatches, runCheck } from "./vendor/check-core.mjs";
import type { CheckInput, CheckOutcome, PaidFetch, Price } from "./vendor/check-core.mjs";

const BASE = "eip155:8453";
const PAYABLE_NETWORK_ID = "base-mainnet";

export const CheckAddressSchema = z
  .object({
    address: z.string().describe("The wallet, token or contract address to check, e.g. 0x... (EVM)."),
    chain: z.string().optional().describe("Optional chain the address is on: base (default for EVM), ethereum, polygon, arbitrum, optimism or solana."),
    ref: z.string().max(64).optional().describe("Optional: your own job or payment id (up to 64 characters), bound into the signed receipt."),
    confirm_price_usd: z
      .number()
      .positive()
      .optional()
      .describe("Leave empty on the first call to see the price. Set it to the quoted price only after the user has seen and agreed to it. Payment is tied to that exact quote; if the price or payee changes, nothing is paid.")
  })
  .strip()
  .describe("Input for checking one address before paying, trading with or approving it.");

/** What the payer factory gets: the exact quote, the cap for it, and the guarded fetch it must use. */
export interface PayerContext {
  quote: Price;
  capUsd: number;
  fetch: typeof fetch;
}

export interface Genesis402ActionProviderConfig {
  /** Rail origin. Default https://twin.unykorn.org. */
  origin?: string;
  /** Lowers the built-in cap per check (USD). It can never raise it; a non-finite or non-positive value means no payment. */
  maxPriceUsd?: number;
  /** Advanced/testing: build the paying fetch from the wallet provider. Default uses @x402/fetch + @x402/evm. */
  paidFetchFactory?: (walletProvider: EvmWalletProvider, ctx: PayerContext) => Promise<PaidFetch>;
}

/**
 * AgentKit's createX402Client signer shape, on the core's guarded fetch, with an x402 client policy that keeps only the
 * lane equal to the quote and a spend control equal to the quoted amount.
 */
export async function x402PaidFetchFromWallet(walletProvider: EvmWalletProvider, ctx: PayerContext): Promise<PaidFetch> {
  const { wrapFetchWithPaymentFromConfig } = await import("@x402/fetch");
  const { ExactEvmScheme } = await import("@x402/evm");
  const account = walletProvider.toSigner();
  const signer = {
    ...account,
    readContract: (args: { address: `0x${string}`; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }) =>
      walletProvider.readContract({ address: args.address, abi: args.abi as never, functionName: args.functionName as never, args: args.args as never })
  };
  const onlyTheQuote = (_version: number, requirements: Array<Record<string, unknown>>) => requirements.filter((r) => laneMatches(r, ctx.quote));
  return wrapFetchWithPaymentFromConfig(ctx.fetch, {
    schemes: [{ network: BASE, client: new ExactEvmScheme(signer as never) }],
    policies: [onlyTheQuote as never],
    spendControls: { maxAmountPerPayment: `$${ctx.quote.usd}` }
  }) as PaidFetch;
}

const DESCRIPTION = `${BRAND}: check one wallet, token or contract address before you pay, trade with or approve it.
Returns pass, review or block with plain-language reasons from public sanctions, scam-list and on-chain signals.
Only an exact match on an official government list gives block; other warning signs give review.
Paid per call in USDC over x402 only (no MPP) from this wallet. Call it first WITHOUT confirm_price_usd: it returns the price, payee and origin and pays nothing.
Show the price to the user; only after they agree, call again with confirm_price_usd set to that price.
${DATA_LINE}
Automated screen of public data: not advice, not KYC, not a compliance determination.`;

export class Genesis402ActionProvider extends ActionProvider<WalletProvider> {
  private readonly origin: string | undefined;
  private readonly maxUsd: number | undefined;
  private readonly paidFetchFactory: (walletProvider: EvmWalletProvider, ctx: PayerContext) => Promise<PaidFetch>;

  constructor(config: Genesis402ActionProviderConfig = {}) {
    super("genesis402", []);
    this.origin = config.origin;
    this.maxUsd = config.maxPriceUsd;
    this.paidFetchFactory = config.paidFetchFactory ?? x402PaidFetchFromWallet;
  }

  async checkAddress(walletProvider: WalletProvider, args: z.infer<typeof CheckAddressSchema>): Promise<string> {
    const input: CheckInput = { address: args.address };
    if (args.chain) input.chain = args.chain;
    if (args.ref) input.ref = args.ref;

    const canPay = walletProvider instanceof EvmWalletProvider && walletProvider.getNetwork().networkId === PAYABLE_NETWORK_ID;
    const confirm = args.confirm_price_usd;
    const factory = this.paidFetchFactory;
    // The wallet is touched only after the core has checked the quote against the confirmation and the cap.
    const payer = confirm != null && canPay
      ? (guardedFetch: typeof fetch, quote: Price) => factory(walletProvider as EvmWalletProvider, { quote, capUsd: quote.usd, fetch: guardedFetch })
      : undefined;

    const outcome: CheckOutcome = await runCheck(input, { origin: this.origin, payer, confirmUsd: payer ? confirm : undefined, maxUsd: this.maxUsd });
    const result: Record<string, unknown> = { ...outcome, summary: formatOutcome(outcome) };
    if (confirm != null && !canPay && outcome.status === "payment_required") {
      result.note = `This provider pays from an EVM wallet on Base mainnet (${PAYABLE_NETWORK_ID}). The wallet is on ${walletProvider.getNetwork().networkId ?? "another network"}, so nothing was paid. Use the payment requirements above with a Base wallet.`;
    }
    if (outcome.status !== "checked") result.disclaimer = DISCLAIMER;
    return JSON.stringify(result, null, 2);
  }

  supportsNetwork = (network: Network): boolean => network.protocolFamily === "evm" || network.protocolFamily === "svm";
}

// Equivalent of decorating checkAddress with @CreateAction({...}). Applied explicitly, with the parameter types set by
// hand, so the module runs without TypeScript's emitDecoratorMetadata: the same technique AgentKit's own
// customActionProvider.ts uses. AgentKit prefixes the name, so the agent sees "Genesis402ActionProvider_check_address".
Reflect.defineMetadata("design:paramtypes", [WalletProvider, Object], Genesis402ActionProvider.prototype, "checkAddress");
{
  const descriptor = Object.getOwnPropertyDescriptor(Genesis402ActionProvider.prototype, "checkAddress")!;
  CreateAction({ name: "check_address", description: DESCRIPTION, schema: CheckAddressSchema })(Genesis402ActionProvider.prototype, "checkAddress", descriptor);
  Object.defineProperty(Genesis402ActionProvider.prototype, "checkAddress", descriptor);
}

export const genesis402ActionProvider = (config: Genesis402ActionProviderConfig = {}) => new Genesis402ActionProvider(config);

export {
  createMintErc8004Action,
  checkAgentIdentity8004,
  resolveChainProfile,
  type MintErc8004Input,
} from "./mint-erc8004.ts";
