# Contributing

This is an experimental project. Discuss changes to authority, confirmation,
closure or donor allocation semantics before implementing them. Maintainers
should judge a change by the behavior it creates for all affected participants,
including absent and dissenting parties.

## Local setup

Use Node.js >=22.13 and npm. No Civic Ledger checkout or AI credential is needed.

```sh
npm ci
npm run check
npm run demo
npx playwright install chromium
npm run test:web
```

On Linux, browser installation may need `npx playwright install --with-deps
chromium`. Set `DELIBERATION_CHROME_PATH` to use an existing compatible browser.
The tests start isolated loopback servers on ephemeral ports, use temporary data
directories and synthetic identities, and clean them up. Browser screenshots
are written to ignored `outputs/`; participant access-link fields are masked.

## Lint and format

`npm run check` enforces ESLint and Prettier before type, syntax and behavioral
checks. JavaScript and TypeScript use the recommended ESLint rules, with explicit
block braces, strict equality and unused-variable checks. Prettier owns layout:
two-space indentation, consistent wrapping, quotes and semicolons. These checks
run on pushes and pull requests through the existing CI workflow.

```sh
npm run lint:fix
npm run format
npm run check
```

`lint:fix` and `format` edit files; `lint` and `format:check` only validate them.
Generated builds, dependencies, local participant data and release artifacts are
excluded. The complete LICENSE and NOTICE are kept unchanged.

## Changes to propose

Keep the core deterministic. Inject identifiers, times, actor permissions and
artifacts instead of adding clocks, network calls or domain-specific authority.
Keep money and donor rules in the donor adapter. New providers need explicit
host configuration and structural validation; never let provider output create
participant approval or weaken a host's policy floor.

Add a behavioral regression test for a meaningful protocol or persistence
change. Useful cases include concurrent writers, stale confirmation, minority
positions, absent actors, malformed provider responses and expiry. Avoid tests
that merely compare source formatting. Run the package-consumer check when
changing exports, declarations or release contents.

Use small pull requests describing the concrete trigger, resulting behavior,
compatibility effects and validation. Keep unrelated edits separate. Before
submitting, remove credentials, real participant records, private transcripts,
local paths and generated test artifacts. Use synthetic reproductions.

## Ownership and licensing

Contribute only material you have the right to submit under AGPL-3.0-only.
Preserve existing attribution and identify third-party material and its license.
No contributor license agreement or transfer of copyright is introduced here.
Do not import client records, meeting transcripts, model evaluation datasets or
prompts whose rights and disclosure permissions are unclear.

## Decision process

Repository maintainers review changes. Changes to defaults or protocol meaning
need an explicit design rationale, compatibility notes and tests. Disagreement
about governance or semantics should remain visible in the issue or PR; a green
test run does not resolve questions of legitimacy. The current maintainer is [@icemilo](https://github.com/icemilo). Use the private
security reporting channel described in SECURITY.md for vulnerabilities.
