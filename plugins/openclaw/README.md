# genesis402-check (OpenClaw / ClawHub skill)

**Genesis402 by UnyKorn** as an OpenClaw skill: check a wallet, token or contract address before your agent pays,
trades with or approves it. The skill folder is `genesis402-check/`: `SKILL.md`, a zero-dependency Node script
(`check.mjs`) and the shared check core.

Status: **LOCAL/DEMO**. Tested against a local fake rail. Not published.

## Primary source
- ClawHub skill format: https://github.com/openclaw/clawhub/blob/main/docs/skill-format.md and
  https://docs.openclaw.ai/clawhub/skill-format (read 2026-10-06): a folder with `SKILL.md`, YAML frontmatter
  `name` (1-64 lowercase letters, numbers, hyphens, matching the folder), `description`, `version`, runtime needs under
  `metadata.openclaw` (`requires.bins`, optional `envVars` with `required: false`), all published skills MIT-0,
  no paid-skill or pricing metadata.
- OpenClaw skill loading: https://docs.openclaw.ai/tools/skills (read 2026-10-06): `metadata` as a single-line JSON5
  object, `{baseDir}` for the skill folder path, `openclaw skills install @owner/<slug>`.
- The two pages differ on `metadata` (nested YAML vs one-line JSON5). The frontmatter uses one line of JSON, which is
  valid for both.
- CLI: `clawhub skill publish <path>`, `clawhub login` (GitHub OAuth), from https://github.com/openclaw/clawhub
  README. Skill version in this repo: **0.1.0**.

## How payment works
Payment is **x402 only**: MPP payment credentials (`Authorization: Payment ...`) are refused. A payment header is read exactly as the rail reads it, and a request with two payment headers is refused. After a payment has left, an answer that shows money may have moved (an owed ticket, a pending settlement, an already-delivered answer or a transaction hash) is reported as `paid: "unknown"` with "Your payment may already have been taken. Do not pay again." and the ticket to redeem; it is never reported as nothing paid. To redeem a ticket, run the same command with the same signed payment and `GENESIS402_OWED_TICKET` or `GENESIS402_SETTLE_TICKET` set.

`check.mjs` only ever returns the price, payee and origin unless it is given a payment signature: an x402 v2 payment
the user signed with their own wallet for that quote, passed on stdin (`--payment-signature-stdin`) or in
`GENESIS402_PAYMENT_SIGNATURE`. It is never accepted on the command line, where process listings and shell history can
see it. The script decodes the signature and sends it only if its amount, asset, payee and network equal the quote.
OpenClaw has no x402 wallet of its own that this skill can call, so the skill never pays by itself. It never holds or
asks for private keys.

The rail origin comes from `GENESIS402_ORIGIN` in the skill's configuration, never from a model argument; it must be
https (http only for localhost). Redirects are never followed.

## Endpoint
The flagship is `POST /check/address` ($0.01), body `{"params": {"value": "<address>", "chain": "base", "ref": "<your id>"}}`,
answering per the `/check` family spec (`agent-economy-2026-10/claude-code-repeat-checks.md` §1.3): `verdict`
(pass, review or block), `coverage` (full or partial), `reasons[]` as `{code, severity, source, detail}` with closed
codes (`OFAC_SDN_ADDRESS`, `SCAM_LIST_ADDRESS`, `BAD_CHECKSUM`, `FORMAT_AMBIGUOUS`, `CONTRACT`,
`PROXY_UPGRADEABLE`, `EOA`, `NO_ACTIVITY`), `sources[]`, `notice`, `subject.normalized`, `as_of`,
`evidence_sha256` and a signed `receipt`. Results show the `notice` every time, say so when coverage is partial,
and branch on reason `code`, never on text. `POST /check` stays a rail alias; the plugins do not call it.

It is live on https://twin.unykorn.org since 2026-10-06 08:54Z (rail release 1006c): `check-address`, $0.01 (10000
atomic USDC on Base, x402 `exact`). `CHECK_ENDPOINT_LIVE` in `genesis402-check/check-core.mjs` is `true`, so the built-in price cap is $0.05.
If `/check/address` ever answers 404, the core falls back to `POST /risk` and maps it onto the same shape: `listed`
with a real OFAC SDN hit to block (`OFAC_SDN_ADDRESS`); `listed` through community or case-registry lists only to
review (`SCAM_LIST_ADDRESS`); a list row that was not checked to review (`LIST_UNAVAILABLE`, coverage partial);
`high_risk` and `medium_risk` to review (`RISK_SIGNAL`); `not_scored` to review (`NOT_SCORED`, coverage partial);
`low_risk` to pass. `/risk` costs $0.25, above the $0.05 cap, so on that fallback the plugins quote but never pay.

`/check/address` is live, so the publishing gate F-31-8 is resolved (checked by the opt-in live contract test,
`G402_LIVE_CONTRACT=1 node --test test/live-contract.test.mjs`).

## Licence note
ClawHub publishes every skill as MIT-0. The rest of this repo is all rights reserved, see `LICENSE`.

## Results
Automated screen of public data by Genesis402 by UnyKorn, operated by UnyKorn LLC (Wyoming). Not advice, not KYC and
not a compliance determination. Questions: kevan@unykorn.org
A pass carries the line: "A 'no match' means nothing was found in the lists named. It is not a clearance."

## Develop
```bash
npm test   # frontmatter rules + check.mjs against a fake rail on 127.0.0.1 (no dependencies)
GENESIS402_ORIGIN=http://127.0.0.1:PORT node genesis402-check/check.mjs 0x1111111111111111111111111111111111111111
```
