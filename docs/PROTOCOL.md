# Protocol version 1

This specification describes the implemented experimental defaults. It is not a
standard, an evaluation of model quality or a promise of stable 1.0 behavior.

## Sessions and transitions

```mermaid
stateDiagram-v2
    [*] --> COLLECTING
    COLLECTING --> AWAITING_CONFIRMATION: accepted synthesis
    AWAITING_CONFIRMATION --> OPTIONS_READY: every required confirmer confirms
    OPTIONS_READY --> AWAITING_CONFIRMATION: a required response changes
    AWAITING_CONFIRMATION --> AWAITING_CONFIRMATION: revised synthesis after modification request
    OPTIONS_READY --> OPTION_SELECTED: authorized selection
    COLLECTING --> CLOSED: close without agreement
    AWAITING_CONFIRMATION --> CLOSED: close without agreement
    OPTIONS_READY --> CLOSED: close without agreement
    CLOSED --> COLLECTING: authorized reopen
    OPTION_SELECTED --> COLLECTING: authorized reopen
```

An authorized close can also cancel a nonterminal session. `CANCELLED` is
terminal. A session awaiting confirmation or ready for selection can be reopened
by an actor with `REOPEN` permission. There is no separately stored `REOPENED`
state; reopening returns to `COLLECTING`.

| Command      | Required permission | Preconditions and effect                                                                                                                                                |
| ------------ | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONTRIBUTE` | `CONTRIBUTE`        | Collecting stage; actor is the contribution author; append a new stable source.                                                                                         |
| `SYNTHESIZE` | `SYNTHESIZE`        | Every required contributor/category is present; initial collection or an active modification request; validate artifact, make it active and require fresh confirmation. |
| `CONFIRM`    | `CONFIRM`           | Current synthesis in confirmation/ready stage; record `CONFIRM`, `MODIFY`, `DISSENT` or `ABSTAIN`; only explicit confirmations from the required set permit selection.  |
| `SELECT`     | `SELECT`            | Options ready; exact current synthesis and option; host veto may reject; record selected outcome.                                                                       |
| `CLOSE`      | `CLOSE`             | Nonterminal session; preserve a reason and `NO_AGREEMENT` outcome.                                                                                                      |
| `CANCEL`     | `CLOSE`             | Nonterminal session; preserve a reason and terminal cancellation.                                                                                                       |
| `REOPEN`     | `REOPEN`            | A noncollecting, noncancelled session; retain sources/artifacts, clear active synthesis and outcome, and resume collection.                                             |

Modification and dissent need substantive explanations. Missing actors and
abstentions are never inferred as consent. A newly generated artifact may not
invent participant responses or contain an approval field. Earlier synthesis
confirmations are tied to their synthesis ID, not inherited by a replacement.

## Artifact checks

Summary items and tensions contain prose and stable source IDs. Every original
contribution must appear in the summary's source coverage. An option contains a
stable ID, title, description, traced conditions, addressed sources and explicitly
unresolved sources. Every source category marked `requiresResolution` must have
one disposition in each option. An addressed source must be linked to a condition;
it cannot also be unresolved. Source IDs must exist and option IDs must be unique.
The implementation applies bounded string/array sizes.

These are structural checks. A misleading sentence can reference every source
and still be inaccurate; adequacy, fairness and faithfulness require review.
Unresolved concerns do not automatically prohibit an option after explicit human
confirmation: hosts needing a stricter policy must implement that rule.

## Event envelope and replay

Every accepted event has `protocolVersion: 1`, the session ID, sequential version
and the full accepted command, including actor, host-supplied time and command ID.
Versions start at 1; state begins at 0. The command's expected version equals the
previous state version. No-op idempotent retries produce no event. Reusing an ID
for a different intention is forbidden by the host contract.

`decide` validates a command. `apply` projects a trusted accepted event.
`project` replays a trusted sequence. The core does not contact a model, read a
database, inspect current time or determine who is authenticated. Events are not
signed or tamper-evident and canonical event hashing is not implemented.

The language-neutral [golden fixture](../tests/fixtures/protocol-v1.json)
records one complete sequence and resulting state. It is a conformance example,
not a complete behavioral specification for every adapter.

## Agreement acceptance is separate

Synthesis confirmation is a statement about representation. Option selection
records an accountable chosen direction. A versioned agreement has explicit
terms, references and required party acceptances; those are additional records.
Changing an agreement cannot silently carry old acceptances forward. The donor
adapter demonstrates how host/domain rules can invalidate terms after an offer
changes without changing the neutral deliberation protocol.

## Deliberate limits

Membership is fixed per session. Default confirmation is unanimity over a
configured set. Ranked voting, consent thresholds, appeals, confidentiality
channels, translations, canonical hashing, signed events and automatic migration
are not implemented. Adapters and future protocol versions need explicit design
and compatibility review rather than claims that the defaults fit all domains.
