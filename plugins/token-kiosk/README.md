# genesis402-token-kiosk (GAIB Token Kiosk Adapter)

**Genesis402 by UnyKorn** provider adapter for [GAIB Token Kiosk](https://token-kiosk.gaib.ai): programmatic x402 credit top-ups (USDC via ERC-3009 and USDT via Permit2 on Base and Arbitrum), optional pre-payment Genesis402 payee checks, SIWE key creation, balance/usage queries, and OpenAI-compatible inference routing. Price shown before you pay; never holds keys.

Status: **SOURCE READY** (tested against local fake servers and checked unpaid against live Token Kiosk endpoints).

## Primary source
- Token Kiosk Docs: https://token-kiosk.gaib.ai/docs
- Token Kiosk OpenAPI 3.1 Spec (version `1.0.0`): https://token-kiosk.gaib.ai/openapi.yaml
- Production base URL: https://api-token-kiosk.gaib.ai

## Use
```ts
import { createTokenKioskAdapter } from "genesis402-token-kiosk";
import { wrapFetchWithPayment } from "@x402/fetch";

const kiosk = createTokenKioskAdapter({
  bearerToken: myBearerToken, // optional, for /v1/chat/completions, /v1/usage, /v1/topups
});

// 1. Quote a $5.00 top-up without paying (shows exact micro-USDC amount, lane, and payTo)
const quote = await kiosk.quoteTopup({ amountUsd: "5.00" });

// 2. Top up with your own x402 payer, guarded fetch, and optional pre-payment Genesis402 check on payTo
const result = await kiosk.topupBalance(
  { amountUsd: "5.00", network: "base", assetSymbol: "USDC" },
  {
    confirmUsd: "5.00",
    maxTopupMicroUsdc: 25_000_000n, // $25.00 cap in integer micro-USDC
    payer: (guardedFetch) => wrapFetchWithPayment(guardedFetch, myX402Client),
    checkPayee: {
      enabled: true,
      genesisPayer: (guardedFetch) => wrapFetchWithPayment(guardedFetch, myX402Client),
      genesisConfirmUsd: 0.01,
    },
  }
);

// 3. Call OpenAI-compatible inference and inspect x-token-kiosk-routed-* headers
const reply = await kiosk.chatCompletion({
  model: "deepseek-v4.1-flash-1214",
  messages: [{ role: "user", content: "Summarize this payload." }],
  max_tokens: 1500,
});
```

## How payment works
Payment is **x402 only**: MPP payment credentials (`Authorization: Payment ...`) are refused. A payment header is read as raw JSON or canonical Base64, and a request carrying both `X-Payment` and `PAYMENT-SIGNATURE` is refused.

- **Two-step quote first**: Calling `quoteTopup` or `topupBalance` without `payer`/`paymentSignature` or `confirmUsd`/`confirmMicroUsdc` performs only an unpaid `POST /v1/topup` quote and returns `paid: false`.
- **Integer-only micro-USDC math**: All top-up amounts, caps (`DEFAULT_MAX_TOPUP_MICRO_USDC = 100_000_000n`, \$100.00), confirmations, and balances use `bigint` micro-USDC (`1_000_000n = $1.00`).
- **Four exact lanes**: Supports Base (`eip155:8453`) and Arbitrum (`eip155:42161`) for USDC (`eip3009`) and USDT (`permit2`).
- **Guarded fetch**: Reaches only `origin + /v1/topup`, never follows redirects, strips `WWW-Authenticate` on 402, checks outgoing `X-Payment` / `PAYMENT-SIGNATURE` payloads (both ERC-3009 and Permit2) against the quoted amount, asset, network, and `payTo`, and reports post-send ambiguity as `paid: "unknown"` with `"Your payment may already have been taken. Do not pay again."`.
- **Optional pre-payment payee check**: When `checkPayee.enabled` is true, `topupBalance` runs `runCheck` from `shared/check-core.mjs` on Token Kiosk's `payTo` address before paying. A `block` verdict stops payment (`payee_blocked`).
- This package never holds, reads, or asks for private keys.

## Develop
```bash
npm install
npm run typecheck
npm run build
npm test
# Opt-in live contract check (free unpaid requests only):
TOKEN_KIOSK_LIVE_CONTRACT=1 npm run test:live
```
