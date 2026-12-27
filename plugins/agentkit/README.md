# genesis402-agentkit (Coinbase AgentKit)

**Genesis402 by UnyKorn**: an AgentKit action provider with one action, `check_address`. It checks a wallet, token or
contract address before your agent pays, trades with or approves it, and returns **pass**, **review** or **block**
(block only for an exact match on an official government list) with plain-language reasons. Price shown before you pay; paid from the AgentKit wallet over x402.

Status: **LOCAL/DEMO**. Tested against a local fake rail and a typed stub of AgentKit's interface. Not published.

## Primary source
- AgentKit action providers: https://github.com/coinbase/agentkit/tree/main/typescript/agentkit/src/action-providers
  (read 2026-10-06): `actionProvider.ts` (`ActionProvider`, `getActions`), `actionDecorator.ts` (`CreateAction`,
  name prefixing, `design:paramtypes` check), `customActionProvider.ts` (applying `CreateAction` without
  `emitDecoratorMetadata`), `x402/x402ActionProvider.ts` (`createX402Client`: `walletProvider.toSigner()` plus
  `readContract` as the x402 signer). npm `@coinbase/agentkit` **0.10.4** (repo `main` is 0.11.0).
- x402 client: npm `@x402/fetch` **2.28.0** and `@x402/evm` **2.28.0** (`wrapFetchWithPaymentFromConfig`,
  `ExactEvmScheme`, `spendControls.maxAmountPerPayment`), the same packages AgentKit depends on.

**Stub, stated plainly:** `@coinbase/agentkit` 0.10.4 pulls in viem, Solana, OpenSea, ZeroDev, Privy and more, so the
tests do not install it. `test/stubs/agentkit.ts` reproduces the documented interface above and the test runner maps
`@coinbase/agentkit` to it (`test/register-agentkit-stub.mjs`). The shipped code imports the real package. The x402
payment path in the tests is the **real** `@x402/fetch` + `@x402/evm` client with a fake signer (no key, no chain).
Before publishing, install the real SDK and type-check against it (see Develop).

## Use
```ts
import { AgentKit } from "@coinbase/agentkit";
import { genesis402ActionProvider } from "genesis402-agentkit";

const agentkit = await AgentKit.from({
  walletProvider, // your existing AgentKit wallet provider (Base mainnet to pay)
  actionProviders: [genesis402ActionProvider()] // optional: { maxPriceUsd: 0.1 } lowers the cap
});
```
The agent sees `Genesis402ActionProvider_check_address` (AgentKit prefixes the class name).

## How payment works
Payment is **x402 only**: MPP payment credentials (`Authorization: Payment ...`) are refused. A payment header is read exactly as the rail reads it, and a request with two payment headers is refused. After a payment has left, an answer that shows money may have moved (an owed ticket, a pending settlement, an already-delivered answer or a transaction hash) is reported as `paid: "unknown"` with "Your payment may already have been taken. Do not pay again." and the ticket to redeem; it is never reported as nothing paid. The AgentKit wallet signs a fresh payment on each call, so a ticket cannot be redeemed through this action; the result shows the ticket and `tx_hash`, and the user can redeem it with the same signed payment from another x402 client or write to kevan@unykorn.org.

1. Call without `confirm_price_usd`: returns the rail's price (USDC, network), payee and origin, and pays nothing.
2. Show the price to the user. After they agree, call again with `confirm_price_usd` set to that price.
3. The provider pays only if the quote is at or below both `confirm_price_usd` and the cap. The cap is $0.05 now that
   `/check/address` is live ($0.01 per check); `maxPriceUsd` can only lower it, and a value that is not a
   finite positive number means the provider never pays.
4. The payment is tied to the quote the user confirmed. The x402 client runs on the core's guarded fetch (quoted
   resource only, no redirects), an x402 client policy keeps only the payment lane equal to the quote (amount, asset,
   payee, network), and the client's spend control is set to the quoted amount. If the price or payee changes before
   signing, nothing is signed and the result is "price or payee changed; nothing was paid".
5. Payment uses the AgentKit wallet provider's signer on **Base mainnet** (`base-mainnet`). On any other network the
   action returns the price and the payment requirements and pays nothing.

This provider never holds, reads or asks for a private key; signing stays inside your AgentKit wallet provider.

## Endpoint
The flagship is `POST /check/address` ($0.01), body `{"params": {"value": "<address>", "chain": "base", "ref": "<your id>"}}`,
answering per the `/check` family spec (`agent-economy-2026-10/claude-code-repeat-checks.md` §1.3): `verdict`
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

`/check/address` is live, so the publishing gate F-31-8 is resolved (checked by the opt-in live contract test,
`G402_LIVE_CONTRACT=1 node --test test/live-contract.test.mjs`).

## Results
Automated screen of public data by Genesis402 by UnyKorn, operated by UnyKorn LLC (Wyoming). Not advice, not KYC and
not a compliance determination. Questions: kevan@unykorn.org
A pass carries the line: "A 'no match' means nothing was found in the lists named. It is not a clearance."

## Develop
```bash
npm install
npm test            # node --test with the AgentKit stub, against a local fake rail on 127.0.0.1
npm run typecheck   # against the stub
npm run build       # also runs on npm pack (prepack); uses types/coinbase-agentkit.d.ts, so no SDK install needed
# before publishing, check against the real SDK:
npm install --no-save @coinbase/agentkit@0.10.4 && npm run typecheck:real
```

## Licence
Copyright UnyKorn LLC, all rights reserved. See `LICENSE`.
