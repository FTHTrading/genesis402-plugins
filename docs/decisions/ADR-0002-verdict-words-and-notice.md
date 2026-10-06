# ADR-0002: Verdict words, notice and no-match line (amends ADR-0001)

- **Status:** Proposed
- **Date:** 2026-10-06
- **Deciders:** Kevan (delegated to Claude via the task 31 coordinator), Claude
- **Scope:** Cross-cutting
- **Amends:** ADR-0001, the "Approved" list (verdict words, notice, headlines). The forbidden list is unchanged.

## Context
Task 29 changed the flagship contract: the route is `POST /check/address`, verdicts are `pass | review | block`, and
every response carries a `notice` (spec `agent-economy-2026-10/claude-code-repeat-checks.md` §1.3). Only an
identifier-level hit on an official sanctions list may produce `block`. The coordinator also required the presence
pack §2.3 line on every pass.

## Decision
Approved strings, replacing the ADR-0001 entries they correspond to:
- Verdict words: "pass", "review", "block" (shown upper-case as the first word of a result).
- "Plain-language verdict (pass, review, block) from public sanctions, scam-list and on-chain signals."
- "Only an exact match on an official government list gives block; other warning signs give review."
- Headlines:
  - pass: "No warning signs were found in the sources checked. A 'no match' means nothing was found in the lists named. It is not a clearance."
  - review: "Review the reasons below before you pay, trade or approve."
  - block: "An exact match was found on the OFAC SDN list. Do not go ahead without your own independent checks."
    (or "...on an official government sanctions list..." when the block code is not `OFAC_SDN_ADDRESS`)
- Notice (the rail's, shown on every result; also the fallback text): "Screening signal from public data. Not a legal
  or compliance determination, not KYC, not advice. Absence from a list is not a clearance."
- Closing line: "Automated screen of public data by Genesis402 by UnyKorn, operated by UnyKorn LLC (Wyoming). Not
  advice, not KYC and not a compliance determination. Questions: kevan@unykorn.org"
- Retired: "ok", "caution", "stop" as verdict words, and "A clean result is not a clearance." (replaced by the no-match line).

## Justification
The verdict words now match the rail, so an agent never has to translate. The headline for block is chosen from the
reason code, not from text, so a scam-list detail that mentions a sanctions list can never read as a sanctions match.

## Consequences
`test/repo.test.mjs` still enforces the forbidden list. The core test pins `NOTICE` and `NO_MATCH_LINE` verbatim.
