# Changelog

The versions below describe local development, not npm or GitHub releases.
No version listed here has been published by this preparation.

## Unreleased — Multi-party Agreements

- Rename the project and repository from Deliberation to Multi-party Agreements.
- Rename the provisional package to `@civic-ledger/multi-party-agreements` and
  update app branding, documentation and repository links.
- Retain the deliberation component, existing protocol identifiers and saved
  records. npm publication remains disabled.

## Linting and formatting

- Apply consistent source formatting with pinned Prettier and editor settings.
- Enforce JavaScript and TypeScript ESLint rules with no tolerated warnings.
- Run read-only lint and format checks in the existing push/PR CI workflow.
- Include the tooling configuration in independent source exports.

## Open-source preparation

- Include the complete AGPL-3.0-only text and preserve origin attribution.
- Add independent dependency locking, source export, package-consumer checks,
  portable browser tests and read-only CI configurations.
- Document the public API, protocol, threat model, contribution process,
  security reporting requirements and publication checklist.
- Keep npm publishing disabled while scope ownership and repository metadata
  remain unconfirmed.

## 0.0.3 — shared agreement prototype

- Add domain-neutral versioned agreement acceptance and a separate donor adapter.
- Track donor intentions, offers, commitments, verification, expiry, dependency
  effects, recipient-confirmed delivery and all-or-nothing allocation.
- Add independent participant links, shared local persistence, optimistic
  concurrency, immutable agreement offer snapshots and atomic submissions.

## 0.0.2 — optional AI reference host

- Add explicit server-side OpenAI drafting and revision to the standalone app.
- Validate generated sources and conditions; keep human confirmation separate.

## 0.0.1 — initial extraction

- Extract deterministic session transitions, common gates and validators.
- Add manual providers, two unrelated in-memory examples and a local web app.
