# Security Policy

## Scope & Architecture

This repository is maintained by **FTH Trading / UnyKorn LLC** as **non-custodial backend financial infrastructure**.

- No live private keys, API tokens, mnemonics, or customer PII belong in this repository.
- All financial, fee, token, and settlement math must use integer-only arithmetic (`uint256`, `u128`/`i128`, or `BigInt`).
- Any credentials required for local testing or deployment must be supplied exclusively through environment variables (see `.env.example`).

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not open a public GitHub issue**.

1. Use GitHub's **Private Vulnerability Reporting** under the **Security** tab of this repository, or
2. Email **security@fthtrading.com** with a clear reproduction path, affected commit/file, and impact assessment.

### Response Targets

- **Initial acknowledgement:** within 48 hours
- **Triage & remediation plan:** within 5 business days
- **Coordinated disclosure:** after a verified fix is released
