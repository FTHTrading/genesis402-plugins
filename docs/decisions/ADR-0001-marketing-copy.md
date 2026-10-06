# ADR-0001: Marketing copy for the Genesis402 plugins

- **Status:** Proposed; approved list amended by ADR-0002
- **Date:** 2026-10-06
- **Deciders:** Kevan, Claude
- **Scope:** Cross-cutting (every plugin README, manifest, skill and tool description in this repo)

## Context
These plugins will be public listings (npm, ElizaOS registry, ClawHub, a Claude Code marketplace). FORGE Phase 5
requires an approved/forbidden phrase list for any surface that is not internal. The canonical brand copy is
`dev/platforms/agent-economy-2026-10/04-PRESENCE-PACK.md` §2.

## Decision
Copy in this repo draws only from the approved list below, and `test/repo.test.mjs` fails the build if any forbidden
term appears in a user-facing file.

### Approved (verbatim)
- Name: "Genesis402 by UnyKorn". Operator: "UnyKorn LLC (Wyoming)". Contact: "kevan@unykorn.org".
- "Check a wallet, token or contract address before you pay, trade with or approve it."
- "Plain-language verdict (ok, caution, stop) from public sanctions, scam-list and on-chain signals."
- "Price shown before you pay." "Nothing has been paid." "never holds or asks for private keys."
- Notice: "Automated screen of public data by Genesis402 by UnyKorn, operated by UnyKorn LLC (Wyoming). Not advice,
  not KYC and not a compliance determination. A clean result is not a clearance. Questions: kevan@unykorn.org"
- Verdict headlines: "No warning signs were found in the sources checked. A clean result is not a clearance." /
  "Review the reasons below before you pay, trade or approve." / "Strong warning signs were found. Do not go ahead
  without your own independent checks."

### Forbidden (any user-facing file)
Presence pack §2.4 list (guarantee and its forms, insured, licensed, certified, approved, trusted by, leading,
largest, institutional-grade, partner, custody and its forms, bank, verified about us, anchored, retired entity and
custodian names, the LEI and MIC that are not ours) plus, for this task, "safe" and "compliant". No revenue figures,
customer counts or ranks.

## Justification
A pre-transaction check is exactly where a reader may take a clean result as permission. The copy must say what was
checked and stop there.

## Alternatives considered
- Reuse the rail's longer `/risk` description verbatim: rejected for listings; too long and names datasets that may
  change. The plugins pass the rail's own reasons through instead.

## Consequences
Adding a phrase means a successor ADR. The grep in `test/repo.test.mjs` is the enforcement point; ADRs, tests and
`.forge/` are excluded from it because they name forbidden terms in order to forbid them.
