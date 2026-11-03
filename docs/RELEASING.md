# Release preparation and publication

This document separates a reviewable experimental source candidate from a public
repository or npm release. The preparation scripts do not create a remote,
push code, publish a package or enable public hosting.

## Review the source candidate

```sh
npm ci
npm run check
npm run demo
npx playwright install chromium
npm run test:web
npm run release:source
```

The default export is a new `.release/source/` directory. It refuses to overwrite
an existing directory; pass another fresh path directly to
`node scripts/export-source.mjs` after building if exporting again. It is a
standalone repository-shaped tree, including the lockfile, CI, tests, reference
host, full license and `SOURCE_MANIFEST.json`. The manifest hashes file bytes;
it is not a cryptographic signature or a source-of-truth guarantee.

No parent-project history, `.env`, `.data/`, private participant export,
node_modules, screenshots or access credentials should be present. The scripts
use path allowlists and a small high-confidence content check. These do not
replace review of source, prompts, fixtures, provenance and third-party rights.
Do not turn the parent application repository public merely to release this
module; start from the scoped export and retain NOTICE.

## Before making a repository public

- Confirm the repository owner, project name, maintainers and actual repository
  URL. The name `@civic-ledger/multi-party-agreements` is provisional and no scope ownership is
  established by this preparation.
- Retain AGPL-3.0-only and the original attribution. Check that every contribution,
  prompt, fixture and dependency is authorized for redistribution. Changing the
  license is a separate decision requiring appropriate rights.
- Configure a verified private security reporting channel and conduct contact;
  update SECURITY.md and CODE_OF_CONDUCT.md with the actual locations. Do not
  publish placeholder addresses or claim an unconfigured channel exists.
- Review the candidate tree and manifest for real records, transcripts,
  credentials, personal paths, unsupported claims and unintended dependencies.
- Run CI in the destination repository. Local passing tests do not mean GitHub
  Actions has run or that model quality has been evaluated.

The source tree can then be reviewed in a new repository. Initializing Git and
choosing the remote are manual owner actions. No existing private history is
needed by the module.

## Before npm publication

```sh
npm run check:package
npm run release:status
npm pack --dry-run
```

`check:package` creates a real tarball, installs it in a separate consumer with
no runtime dependencies, compiles all public import paths and starts the packed
reference app. It also checks synthetic secret/data canaries and the standalone
source export. No npm registry publication occurs.

After confirming an owned name and destination, deliberately update `name`,
`repository`, `bugs.url` and `homepage` in package.json. Update all public import
examples and lockfile names as appropriate. Review a version and changelog entry,
then set `private` to false. The `prepublishOnly` guard refuses the provisional
name, missing metadata or a silent license change. It is a guardrail, not proof
of registry authorization or rights ownership. Keep the package private until
this metadata and the human review are complete.

Publication itself needs the owner's npm account and an explicit decision to
publish. No publisher token, npm trusted publisher or release automation is
configured in this candidate. The CI workflow is read-only and never publishes.

## Compatibility policy

The current protocol and package are experimental `0.0.x`. Every patch may
change semantics; do not imply semver stability before a reviewed 1.0 contract.
Describe behavior changes in CHANGELOG.md. Before upgrading a host, preserve
original configuration/events, replay synthetic golden fixtures, test stored
records on a copy and document any required migration. There is no automatic
migration tool or blanket compatibility guarantee.

For a future stable protocol, require an explicit version/migration decision for
changes to identity, authorization, timestamps, source preservation, confirmation,
closure, agreement acceptance or donor allocation. Model-specific evaluation
results must remain separate from deterministic protocol test claims.
