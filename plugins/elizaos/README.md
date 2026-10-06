# plugin-genesis402 (ElizaOS)

**Genesis402 by UnyKorn**: check a wallet, token or contract address before your ElizaOS agent pays, trades with or
approves it. One action, `CHECK_ADDRESS`, returns **pass**, **review** or **block** with plain-language reasons from
public sanctions, scam-list and on-chain signals. Price shown before you pay.

Status: **LOCAL/DEMO**. Built and tested against a local fake rail. Not published.

## Primary source
- ElizaOS plugin and action interfaces: https://docs.elizaos.ai/plugins/reference (read 2026-10-06), checked by
  type-checking `src/` against `@elizaos/core` **1.7.2** (npm `latest` on 2026-10-06).
- Package layout and publish rules: https://docs.elizaos.ai/guides/publish-a-plugin and
  https://docs.elizaos.ai/cli-reference/publish (name starts with `plugin-`, `images/logo.jpg` 400x400,
  `images/banner.jpg` 1280x640, `agentConfig` in package.json, repository as `github:owner/repo`).

## Install (once published)
```bash
elizaos plugins add plugin-genesis402
```
Then add `plugin-genesis402` to your character's `plugins` list.

## What the action does
1. Finds the first address in the message (EVM `0x…` or Solana), plus `polygon` if the message mentions it.
   `options.ref` (your own job id) is passed through to `/check/address`.
2. Asks the Genesis402 rail for the price. **The first call never pays.** The reply gives the price in USDC and the
   networks accepted, and says nothing has been paid.
3. If another plugin in the same agent has already signed an x402 v2 payment for that quote with the agent's own
   wallet, it can pass it as `options.paymentSignature`; the action forwards it and returns the verdict.

ElizaOS core 1.x has no first-party x402 wallet, so this plugin does not pay by itself. (`@elizaos/plugin-x402` exists
on npm only as 2.0.0 pre-releases that target ElizaOS core `next`, so it is not used here.)
This plugin never holds, reads or asks for a private key.

## How payment works
Payment is **x402 only**: MPP payment credentials (`Authorization: Payment ...`) are refused. A payment header is read exactly as the rail reads it, and a request with two payment headers is refused. After a payment has left, an answer that shows money may have moved (an owed ticket, a pending settlement, an already-delivered answer or a transaction hash) is reported as `paid: "unknown"` with "Your payment may already have been taken. Do not pay again." and the ticket to redeem; it is never reported as nothing paid. To redeem a ticket, call the action again with the same `options.paymentSignature` plus `options.owedTicket` or `options.settleTicket`.


## Settings
| Setting | Required | Meaning |
|---|---|---|
| `GENESIS402_ORIGIN` | no | Rail origin. Default `https://twin.unykorn.org`. |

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
Every result is an automated screen of public data by Genesis402 by UnyKorn, operated by UnyKorn LLC (Wyoming). It is
not advice, not KYC and not a compliance determination. Questions: kevan@unykorn.org
A pass carries the line: "A 'no match' means nothing was found in the lists named. It is not a clearance."

## Develop
```bash
npm install
npm test          # node --test, against a local fake rail on 127.0.0.1
npm run typecheck # against @elizaos/core 1.7.2 types
npm run build
```

## Registry images
`images/logo.jpg` (400x400) and `images/banner.jpg` (1280x640) are the Gate Mark
(https://unykorn.ai/site/assets/mark-color-512.png) on a plain dark background, made locally with ffmpeg 7.1:
```bash
ffmpeg -f lavfi -i color=c=0x0B0D12:s=400x400 -i mark-color-512.png -filter_complex "[1:v]scale=320:320[m];[0:v][m]overlay=40:40:format=auto,format=yuvj420p" -frames:v 1 -q:v 3 images/logo.jpg
ffmpeg -f lavfi -i color=c=0x0B0D12:s=1280x640 -i mark-color-512.png -filter_complex "[1:v]scale=340:340[m];[0:v][m]overlay=110:150:format=auto,drawtext=fontfile='C\:/Windows/Fonts/seguisb.ttf':text='Genesis402 by UnyKorn':fontcolor=white:fontsize=58:x=500:y=(h-text_h)/2,format=yuvj420p" -frames:v 1 -q:v 3 images/banner.jpg
```
