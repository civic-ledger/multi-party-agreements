# API and integration contract

All exports are ESM, with TypeScript declarations. The provisional package name
is `@civic-ledger/multi-party-agreements`. Runtime consumers do not need TypeScript. The core has
no runtime dependencies; the reference server uses Node.js built-ins.

## Sessions

Import from `@civic-ledger/multi-party-agreements`.

| Function                                               | Contract                                                                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `createSession(config: SessionConfig): Session`        | Validate the fixed participant/category configuration and return a version-0 collecting session.                                           |
| `decide(session, command, selectionPolicy?): Event[]`  | Validate actor permissions, stage, expected version and command content. Return one accepted event, or no event for a repeated command ID. |
| `apply(session, event): Session`                       | Project the next trusted accepted event without mutating the previous state. Check protocol version, session and event sequence.           |
| `project(config, events): Session`                     | Reconstruct state by applying a trusted event sequence from version 0.                                                                     |
| `contributionStatus(session)`                          | Return readiness plus missing required categories and participants.                                                                        |
| `currentSynthesis(session)`                            | Return the active artifact or null; earlier artifacts remain in the state.                                                                 |
| `validateSynthesis(value: unknown, session): string[]` | Return structural/coverage errors, including missing source coverage and invalid options.                                                  |
| `validateOptions(value: unknown, session): string[]`   | Check size, option IDs, valid sources, concern disposition and condition tracing.                                                          |

`SessionConfig` contains a host-defined issue, explicit participants, configurable
categories, required contributor IDs and required confirmer IDs. Each participant
has an ID, a `HUMAN` or `SOFTWARE` kind, a descriptive role and explicit permissions.
Permissions are `CONTRIBUTE`, `SYNTHESIZE`, `CONFIRM`, `SELECT`, `CLOSE` and `REOPEN`.
Roles do not grant permissions implicitly. The host must authenticate the actor;
passing `actorId` to a reducer does not authenticate that identity.

Commands have an `id`, `actorId`, `expectedVersion` and UTC `at` timestamp, plus
one discriminated payload: `CONTRIBUTE`, `SYNTHESIZE`, `CONFIRM`, `SELECT`, `CLOSE`,
`CANCEL` or `REOPEN`. Use the exported `Command` union for exact field names.
No reducer generates an ID or reads the current time.

A contribution records its own stable ID, participant ID, category ID and original
text. Contributions are append-only within a session. Additional contributions
must use new IDs; reopening retains originals rather than replacing them.

`decide` throws `DeliberationError` with a `code` when an operation is invalid.
Common codes are `VERSION_CONFLICT`, `ACTOR_UNKNOWN`, `ACTOR_FORBIDDEN`,
`STAGE_INVALID`, `SESSION_TERMINAL`, `CONTRIBUTIONS_INCOMPLETE`, `SYNTHESIS_STALE`,
`OPTIONS_NOT_READY`, `CONFIRMATION_INVALID` and validator-specific errors.
Inspect codes, not English error wording. Treat errors as rejected commands with
no event to persist. Command IDs must not be reused for different intent.

The optional `SelectionPolicy` callback is a host veto invoked only after the
protocol's permission and confirmation checks. It returns null to allow, or an
error code to reject. It cannot bypass required confirmation. The callback gets
copies, and its decision is not re-run during trusted event replay.

## Persistence and concurrency

Authenticate the actor, load the authoritative state, call `decide`, and commit
the returned events only if the stored version still equals `expectedVersion`.
Use a transaction or atomic compare-and-swap. Two clients can independently pass
an in-memory check; only host storage can choose the successful writer.

Persist the original configuration and accepted events. Do not expose an endpoint
that accepts arbitrary client-generated `Event` objects and feeds them to
`apply`. Both `apply` and `project` trust accepted event payloads beyond sequence
checks. An untrusted import needs schema validation and command re-validation
under the host's actual policies, including any historic policy versions.

Source hashes in release manifests check distributed files; they do not add
cryptographic integrity, signatures or hash chaining to session event records.

## General agreements

Import from `@civic-ledger/multi-party-agreements/agreements` or the root export.

- `proposeAgreement(input)` creates versioned terms, host-defined reference
  IDs/revisions, a required party set and empty acceptances.
- `acceptAgreement(agreement, partyId, revision, at)` accepts precisely that
  revision on behalf of an already-authenticated party. It becomes `ACTIVE`
  only when every required party has accepted.
- `invalidateAgreement(agreement)` advances the revision, clears current
  acceptances and returns `NEEDS_RECONFIRMATION`.

These helpers are pure projections. Hosts validate inbound payloads, identities,
timestamps and domain authority, preserve acceptance history, and apply their
own domain preconditions. A library acceptance is not independently verified
identity, a legal signature, a payment or an enforceable legal determination.

## Providers

Import `SynthesisProvider`, `SynthesisInput`, `manualProvider`, `modelProvider`
and `generateSynthesis` from `@civic-ledger/multi-party-agreements/providers`.

A provider implements `synthesize(input): Promise<unknown>`. Input contains the
issue, categories, original contributions, prior synthesis and modification
requests. `manualProvider` returns an explicit supplied artifact. `modelProvider`
requires a host transport callback; it does not choose or call a service itself.
`generateSynthesis` isolates the input and validates a returned artifact; it does
not record a synthesis command or advance the session. Its caller controls
redaction, visibility and provider disclosure.

The optional OpenAI implementation in `web/ai.mjs` belongs to the reference
host, not the core exports. Tests substitute a synthetic transport. Model
faithfulness and actual account access need separate evaluation.

## Donor adapter

Import from `@civic-ledger/multi-party-agreements/donor-coordination`.

`createCoordination`, `decideCoordination`, `applyCoordination` and
`projectCoordination` follow the same injected-time/event approach.
`fundingSummary` reports each stage separately; `allocationStatus` evaluates
verified coverage under the current accepted agreement. Donor-specific role,
expiry, condition, verification, dependency and receipt rules are described in
[REFERENCE_APP.md](REFERENCE_APP.md). They are proposed experimental defaults.
Currency and donor nouns are deliberately not part of the general session model.

## Compatibility

Protocol version 1 is the only supported event version. There is no automatic
migration to a future version. The `0.0.x` API is experimental: assess every
upgrade, replay a synthetic export under the new implementation, and retain
backups of original records. See [RELEASING.md](RELEASING.md).
