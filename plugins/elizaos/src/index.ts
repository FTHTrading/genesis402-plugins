// plugin-genesis402: ElizaOS plugin, action CHECK_ADDRESS. Genesis402 by UnyKorn (UnyKorn LLC, Wyoming).
// Built to the ElizaOS 1.x Plugin / Action interfaces (@elizaos/core 1.7.2, docs.elizaos.ai/plugins/reference).
//
// Payment: ElizaOS core 1.x ships no first-party x402 wallet, so this action never pays by itself. It returns the
// rail's price and payment requirements. If another plugin in the same agent has signed an x402 v2 payment for that
// quote with the agent's own wallet, it can pass it as options.paymentSignature and this action forwards it after
// checking it against the quote. options.owedTicket / options.settleTicket go back with that same payment on a retry.
// x402 only: MPP payment credentials are not supported.
// This plugin never holds, reads or asks for a private key.
import type { Action, ActionResult, HandlerCallback, HandlerOptions, IAgentRuntime, Memory, Plugin, State } from "@elizaos/core";
import { BRAND, DATA_LINE, DISCLAIMER, formatOutcome, parseAddress, runCheck } from "./vendor/check-core.mjs";
import type { CheckInput, CheckOutcome } from "./vendor/check-core.mjs";

const ACTION = "CHECK_ADDRESS";

function inferChain(text: string): string | undefined {
  const t = text.toLowerCase();
  if (/\bpolygon\b|\bmatic\b/.test(t)) return "polygon";
  return undefined; // the rail defaults to base
}

function toResult(outcome: CheckOutcome, text: string): ActionResult {
  const values: Record<string, unknown> = { status: outcome.status, paid: outcome.paid };
  if (outcome.status === "checked") {
    values.verdict = outcome.verdict;
    values.priceUsd = outcome.price_usd;
    values.coverage = outcome.coverage;
    values.reasonCodes = outcome.reasons.map((r) => r.code);
  }
  if ("price" in outcome && outcome.price) values.priceUsd = outcome.price.usd;
  const failed = outcome.status !== "checked" && outcome.status !== "payment_required";
  return { success: !failed, text, values, data: { genesis402: outcome }, ...(failed ? { error: outcome.message } : {}) };
}

export const checkAddressAction: Action = {
  name: ACTION,
  similes: ["CHECK_WALLET", "SCREEN_ADDRESS", "CHECK_BEFORE_PAYING", "ADDRESS_RISK_CHECK", "PRE_TRADE_CHECK"],
  description:
    `${BRAND}: check one wallet, token or contract address before paying, trading with or approving it. ` +
    "Returns pass, review or block with plain-language reasons from public sanctions, scam-list and on-chain signals; only an exact match on an official government list gives block. " +
    "Paid per call over x402 only (no MPP); the price, payee and origin are shown before anything is paid. " +
    `${DATA_LINE} Automated screen, not advice.`,
  validate: async (_runtime: IAgentRuntime, message: Memory, _state?: State): Promise<boolean> => parseAddress(String(message?.content?.text ?? "")) !== null,
  handler: async (runtime: IAgentRuntime, message: Memory, _state?: State, options?: HandlerOptions, callback?: HandlerCallback): Promise<ActionResult> => {
    const text = String(message?.content?.text ?? "");
    const found = typeof options?.address === "string" ? { address: options.address } : parseAddress(text);
    if (!found) {
      const err = `${BRAND}: no wallet, token or contract address found in the message.`;
      return { success: false, text: err, error: err, values: { status: "invalid_input", paid: false } };
    }
    const input: CheckInput = { address: found.address };
    const chain = typeof options?.chain === "string" ? options.chain : inferChain(text);
    if (chain) input.chain = chain;
    if (typeof options?.ref === "string") input.ref = options.ref;

    const origin = runtime.getSetting?.("GENESIS402_ORIGIN");
    const outcome = await runCheck(input, {
      origin: typeof origin === "string" && origin ? origin : undefined,
      paymentSignature: typeof options?.paymentSignature === "string" ? options.paymentSignature : undefined,
      owedTicket: typeof options?.owedTicket === "string" ? options.owedTicket : undefined,
      settleTicket: typeof options?.settleTicket === "string" ? options.settleTicket : undefined
    });
    const reply = formatOutcome(outcome);
    if (callback) await callback({ text: reply, actions: [ACTION], source: message?.content?.source });
    return toResult(outcome, reply);
  },
  examples: [
    [
      { name: "{{user}}", content: { text: "Before I send 50 USDC, check 0x1111111111111111111111111111111111111111" } },
      { name: "{{agent}}", content: { text: "Genesis402 by UnyKorn: this check costs $0.25 USDC on Base. Nothing has been paid.", actions: [ACTION] } }
    ],
    [
      { name: "{{user}}", content: { text: "Is it ok to approve 0x3333333333333333333333333333333333333333 on polygon?" } },
      { name: "{{agent}}", content: { text: "I can check that address first. The price is shown before anything is paid.", actions: [ACTION] } }
    ]
  ]
};

export const genesis402Plugin: Plugin = {
  name: "genesis402",
  description: `${BRAND}: check an address before your agent pays, trades with or approves it. ${DISCLAIMER}`,
  actions: [checkAddressAction]
};

export default genesis402Plugin;

export {
  createElizaMintErc8004Action,
  checkAgentIdentity8004,
  resolveChainProfile,
  type ElizaMintErc8004Params,
} from "./mint-erc8004.ts";
