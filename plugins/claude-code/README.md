# genesis402 (Claude Code plugin)

**Genesis402 by UnyKorn** inside Claude Code: a skill, `/genesis402:check-before-you-pay`, that checks a wallet,
token or contract address before Claude helps you pay, trade with or approve it, plus the `genesis402` MCP server
(`genesis402-mcp` from npm, pinned to **0.4.0**) that the skill calls.

Status: **LOCAL/DEMO**. Validated with `claude plugin validate` and tested against a local fake rail. Not published.
**Publishing is gated on genesis402-mcp 0.4.0 being on npm** (flag F-31-11). `/check/address` is live (F-31-8 resolved).

## Primary source
- Plugin manifest and layout: https://code.claude.com/docs/en/plugins-reference (read 2026-10-06):
  `.claude-plugin/plugin.json`, `skills/<name>/SKILL.md`, `.mcp.json` at the plugin root.
- Plugin components (skills, MCP servers): https://code.claude.com/docs/en/plugins/components
- Marketplace file: https://code.claude.com/docs/en/plugins/marketplace-reference (`.claude-plugin/marketplace.json`
  at the repo root, relative `source`).
- Checked with Claude Code **2.1.273** (`claude plugin validate`). The docs say `.mcp.json` entry checks need
  v2.1.281 or later, so on 2.1.273 the MCP entry was checked by this repo's tests instead.
- MCP server: npm `genesis402-mcp`, pinned to **0.4.0** in `.mcp.json` (`genesis402_catalog`, `genesis402_call`,
  quote-only unless the caller passes `payment_signature`). 0.4.0 carries the quote guard; it is not on npm yet, so
  the tests run the 0.3.10 harness for the quote-only path.

## Install (once the repo is public and 0.4.0 is on npm)
```text
/plugin marketplace add FTHTrading/genesis402-plugins
/plugin install genesis402@genesis402
```
On Windows, if `npx` does not start from `.mcp.json`, the Claude Code MCP docs suggest wrapping it as
`cmd /c npx -y genesis402-mcp@0.4.0`.

## How payment works
- **Quote first.** `.mcp.json` starts the server with `GENESIS402_LIVE=0` and an empty `GENESIS402_PAYER_KEY`.
  genesis402-mcp builds a self-paying wallet only when `GENESIS402_LIVE=1` and a payer key are both set. So even if
  your environment holds those, the server this plugin starts only quotes. Claude Code 2.1.273 spreads a server's
  `env` block over the parent environment (tested: `test/mcp-env.test.mjs`).
- **You pay with your own wallet.** Every paid call first returns the price, payee and resource (`QUOTE_ONLY`, nothing
  paid). The skill shows them and asks you. If you agree, you sign the x402 payment with your own wallet and Claude
  passes it back as `payment_signature`.
- **x402 only.** MPP payment credentials are not supported.
- **This plugin does not use the shared check core of the other plugins.** Pinning a payment to the quote is done by
  genesis402-mcp 0.4.0's own guard, and by the skill's instruction to sign exactly the quoted amount and payee.
- **If money may have moved** (an owed ticket, a pending settlement, an already-delivered answer or a transaction
  hash), the skill says "Your payment may already have been taken. Do not pay again." and shows the ticket to redeem.
- This plugin never holds or asks for private keys.

genesis402-mcp 0.3.10's own dependencies use caret ranges (`@x402/*`, `viem`, `@modelcontextprotocol/sdk`), which
`npx` resolves on each machine; 0.4.0 pins them (flag F-31-10).

## Endpoint
The flagship `check-address` endpoint (`POST /check/address`, $0.01, `params.value`) is live since 2026-10-06 08:54Z.
The skill looks for it in the live catalog first and uses `risk` ($0.25) only if it is missing. The skill shows the result's `notice` every time, says so when `coverage` is
`partial`, and branches on reason `code` (`OFAC_SDN_ADDRESS`, `EU_FSF_ADDRESS`, `UK_SANCTIONS_ADDRESS`, `LIST_STALE`,
`SCAM_LIST_ADDRESS`, ...), never on text.

`/check/address` is live (F-31-8 resolved). This plugin still waits for genesis402-mcp 0.4.0 on npm (F-31-11).

## Results
Automated screen of public data by Genesis402 by UnyKorn, operated by UnyKorn LLC (Wyoming). Not advice, not KYC and
not a compliance determination. Questions: kevan@unykorn.org
A pass carries the line: "A 'no match' means nothing was found in the lists named. It is not a clearance."

## Develop
```bash
npm install   # test harness only: genesis402-mcp@0.3.10 (until 0.4.0 is on npm) and the MCP client SDK
npm test      # manifest + claude plugin validate + the skill's tool flow against a fake rail on 127.0.0.1
claude --plugin-dir . # try it locally
```
