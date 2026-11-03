# Multi-party Agreements

An experimental platform for forming and coordinating agreements among multiple
parties. It combines a standalone web app with a TypeScript core for structured
deliberation, versioned agreement terms and explicit party acceptance. Participants
contribute perspectives, review source-linked options, and track commitments,
verification, expiry and the effects of changes.

The core has **no runtime dependencies** and no network, database, system clock,
or model calls. A standalone local reference app includes manual and optional
AI synthesis, plus a donor-coordination adapter for “many donors, one outcome.”
It runs independently of Civic Ledger, from which the initial policy helpers
were extracted.

Previously named **Deliberation**. The discussion component retains that name;
existing saved records and protocol identifiers are unchanged.

**Status:** experimental `0.0.3`. Source is available in
[`civic-ledger/multi-party-agreements`](https://github.com/civic-ledger/multi-party-agreements).
The name `@civic-ledger/multi-party-agreements` remains provisional; npm publishing is deliberately
disabled until the maintainer confirms an owned npm scope.
This is not a stable 1.0 protocol or a production financial service.

## Try the source

Node.js >=22.13 and npm are required. From this directory, including when it is
copied out of the parent project:

```sh
npm ci
npm run check
npm run demo
npm start
```

Open [local deliberation](http://127.0.0.1:4317) or
[shared agreements](http://127.0.0.1:4317/coordination.html). Manual operation
needs no AI account. Optional AI uses your own key through the reference app's
AI settings or a private `.env`; never commit that file. See
[reference-app instructions](docs/REFERENCE_APP.md).

## Use the module

The package is not on the public registry. To evaluate the built npm artifact:

```sh
npm run build
npm pack
# In a separate project, install the resulting local .tgz file with npm install.
```

```ts
import {
  createSession,
  decide,
  apply,
  type SessionConfig,
} from "@civic-ledger/multi-party-agreements";

const config: SessionConfig = {
  id: "architecture-review",
  issue: {
    title: "Choose a background job architecture",
    description: "Compare approaches while preserving reliability and workload concerns.",
  },
  participants: ["alex", "sam"].map((id) => ({
    id,
    kind: "HUMAN",
    role: "participant",
    permissions: ["CONTRIBUTE", "SYNTHESIZE", "CONFIRM", "SELECT"],
  })),
  categories: [{ id: "concern", required: true, requiresResolution: true, minimumLength: 10 }],
  requiredContributorIds: ["alex", "sam"],
  requiredConfirmerIds: ["alex", "sam"],
};

let session = createSession(config);
const events = decide(session, {
  id: "command-1",
  actorId: "alex",
  expectedVersion: 0,
  at: "2026-10-22T09:00:00.000Z",
  type: "CONTRIBUTE",
  contribution: {
    id: "concern-1",
    participantId: "alex",
    categoryId: "concern",
    text: "Jobs need to survive a process restart without running twice.",
  },
});
for (const event of events) session = apply(session, event);
```

The host authenticates the actor and atomically persists accepted events against
the expected version. The core does not infer authority or treat a model as a
human participant. See the [API and integration contract](docs/API.md),
[protocol specification](docs/PROTOCOL.md) and complete
[in-memory examples](examples/run.ts).

## Package boundaries

| Export                                                    | Purpose                                                                                    |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `@civic-ledger/multi-party-agreements`                    | Pure session commands, state projection, validators, policy helpers and general agreements |
| `@civic-ledger/multi-party-agreements/providers`          | Optional provider interface, manual provider and explicit model transport hook             |
| `@civic-ledger/multi-party-agreements/agreements`         | Versioned agreement terms and explicit party acceptance                                    |
| `@civic-ledger/multi-party-agreements/donor-coordination` | Separate experimental donor, expiry, evidence, dependency and funding rules                |

The `web/` directory is a reference host, not part of the neutral protocol. Its
OpenAI connection stays server-side. Its shared agreement mode uses scoped
participant links and atomic local file persistence. It binds only to loopback;
remote hosting, verified real-world identity and multi-process operation are
not supported. It does not hold or transfer money.

## What the defaults mean

- Every configured confirmer must explicitly confirm the current synthesis.
  Missing responses, abstention, dissent and modification requests block selection.
- A new synthesis requires fresh confirmation. Original contributions and
  earlier artifacts remain available through the event record.
- Conditions reference recorded contributions. Every concern requires an
  explicit addressed or unresolved disposition for each option. Structural
  coverage does not prove semantic faithfulness or adequacy.
- Selecting an option and accepting an agreement are distinct actions. AI never
  approves its own draft, commits funds, or provides a participant acceptance.
- Closing without agreement is valid. Hosts choose the participant set,
  permissions, policy constraints and accountability arrangements.

These are published design assumptions, not a claim that the protocol is neutral
or guarantees fairness, consensus, legal validity or a good outcome. Review the
[threat model](docs/THREAT_MODEL.md) and [security policy](SECURITY.md) before
embedding it.

## Develop and contribute

```sh
npm run check          # ESLint, Prettier, types, syntax, protocol, HTTP and package tests
npx playwright install chromium
npm run test:web       # Independent local, AI-mock and five-party browser flows
```

Use `npm run lint:fix` and `npm run format` to apply the repository conventions.
CI runs the read-only `lint` and `format:check` commands as part of `check`.

A local Chromium executable can be supplied through `DELIBERATION_CHROME_PATH`.
Tests use synthetic records and provider responses; no paid model call or real
credential is required. A live model evaluation is separate from protocol
conformance. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Prepare a release

```sh
npm run check:package
npm run release:status
npm run release:source
```

The source export contains its own lockfile, tests, CI, documentation, complete
license and a SHA-256 file manifest. It excludes local credentials, participant
records, node_modules and repository history. The npm tarball includes the built
exports, corresponding TypeScript source, reference app and documentation;
maintainer tests and CI are in the source export. Neither command publishes.

The publication guard intentionally reports unresolved package ownership and
repository metadata. Complete [RELEASING.md](docs/RELEASING.md), including the
rights/provenance and private-reporting review, before making a public release.

## License

[AGPL-3.0-only](LICENSE), preserving the existing copyright attribution in
[NOTICE](NOTICE). No license change or trademark rights are implied. A different
license would require a separate rights review.
