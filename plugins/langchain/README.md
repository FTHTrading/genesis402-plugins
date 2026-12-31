# genesis402-langchain (LangChain JS)

**Genesis402 by UnyKorn** as a LangChain JS tool, `genesis402_check_address`: check a wallet, token or contract address
before your agent pays, trades with or approves it. Returns **pass**, **review** or **block** (block only for an
exact match on an official government list) with plain-language reasons. Price shown before you pay.

Status: **v0.1.0**. Unit tests run against a local fake rail. The live price quote is checked with free requests; no paid call is part of the test suite. (Optional target: LangChain has no paid-tool
marketplace, so this is a library for builders, not a listing.)

## Primary source
- Tools in LangChain JS v1: https://docs.langchain.com/oss/javascript/langchain/tools (read 2026-10-06):
  `tool(func, { name, description, schema })` with a zod schema and a snake_case name. The docs import `tool` from the
  `langchain` package (1.5.15 on npm), which re-exports it from `@langchain/core/tools`; this package depends only on
  `@langchain/core` **1.2.16** and `zod` **4.6.5**. Type-checked against those versions.

## Install
```bash
npm install genesis402-langchain @langchain/core zod
```

## Use
```ts
import { createGenesis402CheckTool } from "genesis402-langchain";

import { wrapFetchWithPayment } from "@x402/fetch";

const checkTool = createGenesis402CheckTool();            // price only, never pays
// or, with your own x402 client (built around your own wallet):
const paying = createGenesis402CheckTool({ payer: (guardedFetch) => wrapFetchWithPayment(guardedFetch, myX402Client) });
```

## How payment works
Payment is **x402 only**: MPP payment credentials (`Authorization: Payment ...`) are refused. A payment header is read exactly as the rail reads it, and a request with two payment headers is refused. After a payment has left, an answer that shows money may have moved (an owed ticket, a pending settlement, an already-delivered answer or a transaction hash) is reported as `paid: "unknown"` with "Your payment may already have been taken. Do not pay again." and the ticket to redeem; it is never reported as nothing paid. A ticket is redeemed with the same signed payment; the tool shows the ticket and `tx_hash`, and the caller redeems it with its own x402 client or writes to kevan@unykorn.org.

LangChain has no x402 wallet of its own. Without `payer` the tool returns the price, payee, origin and payment
requirements and pays nothing.

With `payer`, the tool pays only when `confirm_price_usd` is at or above the quote and the quote is at or below the
cap. The cap is $0.05 now that `/check/address` is live ($0.01 per check); `maxPriceUsd` can only lower
it, and a value that is not a finite positive number means the tool never pays.

`payer` is a factory: the tool hands it a guarded fetch and the payer must make **every** request through it and must
not re-quote. The guarded fetch reaches only the quoted resource, never follows a redirect, and refuses any 402 or
outgoing payment whose amount, asset, payee or network differs from the quote the user confirmed ("price or payee
changed; nothing was paid"). A payer that uses its own fetch instead bypasses these checks, so do not do that. This
tool never holds or asks for private keys.

## Endpoint
The flagship is `POST /check/address` ($0.01), body `{"params": {"value": "<address>", "chain": "base", "ref": "<your id>"}}`,
answering per the `/check` family spec: `verdict`
(pass, review or block), `coverage` (full or partial), `reasons[]` as `{code, severity, source, detail}` with closed
codes (`OFAC_SDN_ADDRESS`, `SCAM_LIST_ADDRESS`, `BAD_CHECKSUM`, `FORMAT_AMBIGUOUS`, `CONTRACT`,
`PROXY_UPGRADEABLE`, `EOA`, `NO_ACTIVITY`), `sources[]`, `notice`, `subject.normalized`, `as_of`,
`evidence_sha256` and a signed `receipt`. Results show the `notice` every time, say so when coverage is partial,
and branch on reason `code`, never on text. `POST /check` stays a rail alias; the plugins do not call it.

It is live on https://twin.unykorn.org since 2026-10-06 08:54Z (rail release 1006c): `check-address`, $0.01 (10000
atomic USDC on Base, x402 `exact`). `CHECK_ENDPOINT_LIVE` in `src/vendor/check-core.mjs` is `true`, so the built-in price cap is $0.05.
If `/check/address` ever answers 404, the core falls back to `POST /risk` and maps it onto the same shape: `listed`
with a real OFAC SDN hit to block (`OFAC_SDN_ADDRESS`); `listed` through community or case-registry lists only to
review (`SCAM_LIST_ADDRESS`); a list row that was not checked to review (`LIST_UNAVAILABLE`, coverage partial);
`high_risk` and `medium_risk` to review (`RISK_SIGNAL`); `not_scored` to review (`NOT_SCORED`, coverage partial);
`low_risk` to pass. `/risk` costs $0.25, above the $0.05 cap, so on that fallback the plugins quote but never pay.

The live contract is checked by an opt-in test in the repository (
`G402_LIVE_CONTRACT=1 node --test test/live-contract.test.mjs`).

## Results
Automated screen of public data by Genesis402 by UnyKorn, operated by UnyKorn LLC (Wyoming). Not advice, not KYC and
not a compliance determination. Questions: kevan@unykorn.org
A pass carries the line: "A 'no match' means nothing was found in the lists named. It is not a clearance."

## Develop
```bash
npm install
npm test
npm run typecheck
npm run build
```
