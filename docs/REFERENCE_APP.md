# Multi-party Agreements

An experimental standalone web app and TypeScript core extracted from Civic
Ledger's multi-party deliberation. Run it without Civic Ledger, Cloudflare,
React or a database. Manual synthesis needs no AI account; AI synthesis uses
your own OpenAI API key. The package has no runtime dependencies.

## Try the web app

From the standalone source directory:

```sh
npm ci
npm run build
npm start
```

The original Civic Ledger checkout also provides `npm run dev:deliberation` as a convenience wrapper.

Open http://127.0.0.1:4317. Create a topic and name the participants, or load a
technical architecture or community planning example. Each participant records
their perspectives; the facilitator drafts a synthesis and options; participants
confirm, request revision, dissent, or abstain; then a participant selects an
option. The group can also close without agreement and reopen the discussion.

The interface supports manual and AI synthesis. Original perspectives seed an
editable manual draft, or OpenAI can draft and revise options from the record.
Conditions must reference original contributions.
Each concern must be explicitly addressed by a linked condition or marked
unresolved. Referencing a source establishes traceability, not factual accuracy
or the adequacy of the proposed condition: participants assess those.

The original deliberation page is a **single-browser local prototype**. Participant switching simulates
identities, not authentication. Saved sessions use browser localStorage;
unfinished facilitator drafts are held in memory. Everyone using this browser
profile can read the record. Export downloads the configuration and event log.
That original page has no multi-device collaboration, account system, backend
persistence or confidential contribution channel. The shared workspace below
adds server persistence and separate participant access links. The server binds
only to loopback. Set `DELIBERATION_PORT` to change the default port.

## Enable AI in the standalone app

For donor coordination, start with the shared workspace described below. AI is
optional and never records a financial commitment, verifies evidence, or accepts
an agreement on anyone's behalf.

1. Start the app and open **AI settings** in the header.
2. Enter your **OpenAI API key** and keep the default model, or choose a
   Responses API model that supports structured outputs.
3. Choose **Save for this run**. The key stays in local server memory and is
   cleared when that server process stops. "Key loaded" indicates configuration,
   not that OpenAI has verified the credential.
4. Gather every participant's perspectives, then choose **Draft with AI**.
5. Review and edit the draft, then **Share for confirmation**. The model cannot
   confirm, select or approve its own output. After a participant requests a
   modification, the facilitator can choose **Revise with AI**.

For persistent local configuration, copy `.env.example` to `.env` in this
standalone folder and set `OPENAI_API_KEY`. The server also accepts
`OPENAI_API_KEY` and `OPENAI_MODEL` from the shell environment. It loads only
the standalone package's `.env`, not Civic Ledger's configuration. Keep `.env`
private; it is not served to the browser, committed, or bundled in the ZIP.
Restart the server after changing the file.

```dotenv
OPENAI_API_KEY=your_openai_api_key
OPENAI_MODEL=gpt-4.1-mini
```

The default model is configurable. The implementation uses the OpenAI Responses
API and [strict structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses).
It makes one request per click, with a 90-second timeout and no automatic paid
retry. AI requests send the topic, original contribution IDs and text, category
labels and resolution requirements, the previous active synthesis, and current
modification requests. They do not send the full event log, participant display
names, or the credential as prompt data. The key is sent only in the server's
authorization header to OpenAI. No credential is saved in localStorage or
conversation exports. The request uses `store: false`; this does not establish
zero-retention handling by the provider.

Generated drafts are checked for complete source coverage, valid references,
bounded fields, option uniqueness and explicit concern handling before reaching
the editor. Publishing the draft still invokes protocol validation. Editing an
AI draft keeps its model/provider provenance; the publishing actor is recorded
in the accepted event. A new synthesis always needs fresh confirmation.
Requests too large for this local AI path, incomplete/refused outputs and
provider errors leave the original record intact. Manual drafting remains
available. A request already sent may still be billed if you switch conversations
or close the tab; stale results cannot overwrite the current conversation.

The integration and browser tests use synthetic provider responses. A live
OpenAI smoke test requires your configured key and API account access.

## Shared multi-party agreement: many donors, one outcome

Open `/coordination.html` on the same standalone server. Create one outcome,
one currency, an all-or-nothing target, a coordinator, a recipient, an independent
verifier, and at least two donors. The first test uses distinct roles and whole
offer amounts; the UI supports EUR, USD and GBP with two decimal places.

The creator receives coordinator access and a separate participant link for
each donor, the recipient and the verifier. Each link grants only that role;
there is no impersonation dropdown. Share each participant only their own link.
Access tokens live in URL fragments until the page moves them to sessionStorage
and removes the fragment; they are never included in API responses to other
participants, exports, or stored event records. The server stores only token
hashes. A coordinator can replace a link, revoking the old credential.

Shared records and scoped credentials are persisted in the standalone package's
`.data/` directory using atomic file replacement. Requests are serialized per
workspace and use an optimistic shared revision check. A person's three-part
perspective and a newly published offer are accepted atomically. The server derives the actor from the access
credential and its own clock; clients cannot impersonate a donor or submit an
expiry event as an automated actor. Agreement data and AI credentials are not
included in distributed ZIPs. Back up `.data/` independently if keeping records.

This is a **shared local server prototype**, tested across independent browser
contexts. It survives server restarts and supports several participants on the
same server. It still binds to loopback; separate machines cannot join until a
hosted service is implemented. Bearer links establish access to a declared role,
not independently verified real-world identity or a legal signature. There is
no payment integration, banking custody, email delivery, multi-process locking,
or production deployment in this prototype.

### Proposed test rules

These rules implement the distinctions in the supplied “Many donors, one
outcome” brief. They are experimental design choices, not a state machine
established by the meeting.

| Recorded stage                     | Who records the transition                      | Counts toward allocation?                 |
| ---------------------------------- | ----------------------------------------------- | ----------------------------------------- |
| Intention                          | Donor                                           | No                                        |
| Conditional offer, with a deadline | Donor                                           | No                                        |
| Accepted commitment                | Recipient accepts donor's current offer         | No                                        |
| Declared reservation evidence      | Donor, after condition verification             | No                                        |
| Verified reservation               | Independent verifier attests the evidence       | Only under the current accepted agreement |
| Delivered                          | Recipient confirms previously declared delivery | Records receipt as a fact                 |

Each offer retains its own amount, currency context, revision, availability
deadline, conditions, verification attestations, and links to other offers.
Reservations are evidence-backed declarations, not funds held by this software.
Conditions must be verified by the separate verifier before a donor can declare
a reservation. The recipient must accept an offer before it can enter a plan.
The coordinator proposes shared terms and includes specific current offer
revisions. Each included donor plus the recipient explicitly accepts that same
agreement revision. Synthesis confirmation and option selection remain separate
from these agreement acceptances.

Allocation is ready only when the current agreement has every required
acceptance and its included current verified reservations plus confirmed
deliveries meet the full target. Intentions, unaccepted offers, unreserved
commitments, stale dependencies, expired offers and reservations outside the
agreement never fill this gate. Offers remain separate; the app does not pool
or transfer funds. The initial adapter records full offer deliveries only.

A donor can link a waiting position to an offer that appears to cover the need.
Expiry, withdrawal or changed terms flag direct and transitive dependents for
review, surface the affected parties, invalidate affected agreement acceptances,
and block allocation. Acknowledging a change does not imply renewed consent.
Current deadlines are checked on server reads and mutations; active clients
refresh every three seconds. Expiry is recorded as a host-generated event at
the time it is observed, with the original deadline retained. No email or
background notification is sent. Pending form edits are preserved when another
party changes the record, and stale submissions are rejected.

Revised offers need fresh recipient acceptance and verification. Agreement
terms bind to immutable offer snapshots, so the old agreement continues to
display the old amount, conditions and deadline after a donor changes an offer.
Rebuilding the agreement requires fresh acceptance from every required party.
Original revisions, evidence and human acceptances remain in the event log.
Receipt acknowledgment can arrive after expiry if the delivery was already
declared under a then-ready agreement; receipt is recorded without silently
restoring stale agreement acceptance. Correction/dispute flows and partial
deliveries are future adapter work.

The Deliberation tab uses the same core, with shared participant contributions,
manual or AI synthesis, dissent and abstention, fresh confirmation after revision,
and option selection. AI receives an additional current funding snapshot with
amounts, offer states, conditions, evidence references and deadlines. It may
draft an approach; it cannot promote an intention into a commitment or reserve,
deliver or accept funds. The snapshot is untrusted model input; a stale draft
cannot overwrite a newer shared record.

`@civic-ledger/multi-party-agreements/agreements` provides a domain-neutral versioned acceptance
model. `@civic-ledger/multi-party-agreements/donor-coordination` is a separate domain adapter with
the donor lifecycle, expiry, evidence gates, dependency impacts and funding
readiness. Keeping that adapter separate avoids imposing money or donor roles
on the general deliberation protocol.

## Run the core separately

The `packages/deliberation` directory can be copied out of this repository:

```sh
npm install
npm run build
npm test
npm run demo
node web/server.mjs
```

If using the supplied standalone ZIP, `dist/` is already built: extract it and
run `npm start` in the extracted app directory. No installation is needed to
run that bundled local app.

Node >=22.13 is required for TypeScript examples and tests. The build emits
ordinary ESM JavaScript and declarations to `dist/`; consumers of the built
library do not need TypeScript at runtime. The private `0.0.3` package has not
been published. It retains the source repository's AGPL-3.0-only license.

## Small public API

```ts
import { createSession, decide, apply, project } from "@civic-ledger/multi-party-agreements";

let session = createSession(config);
const events = decide(session, {
  id: "command-1",
  actorId: "participant-1",
  expectedVersion: 0,
  at: "2026-10-08T10:00:00.000Z",
  type: "CONTRIBUTE",
  contribution: {
    id: "contribution-1",
    participantId: "participant-1",
    categoryId: "concern",
    text: "We need a bounded recurring workload.",
  },
});
for (const event of events) session = apply(session, event);
// Persist config and accepted events; reconstruct with project(config, events).
```

See `examples/fixtures.ts` for complete configurations and `examples/run.ts`
for two complete flows. Identity, actor kind, role, permissions, required
contributors and confirmers, and contribution categories are explicit inputs.
E/C/S is an optional template, not a protocol requirement. Use
`contributionStatus`, `validateSynthesis`, and `validateOptions` to inspect
readiness and generated artifacts.

The reducer performs no I/O and generates no identifiers or times. Hosts
provide command IDs, timestamps and expected versions. Accepted events contain
their input commands, including source contributions, artifacts and decisions.
Command retries with the same ID produce no events; do not reuse an ID for
different intent. Hosts must authenticate the actor, atomically compare the
stored version before persisting, and restrict event creation to `decide`.
`apply` checks event version and sequence but trusts accepted event payloads;
it is a projector, not an importer for untrusted event logs. Replay uses protocol
version 1; other versions are rejected. Configuration is fixed per session.

```text
COLLECTING → AWAITING_CONFIRMATION → OPTIONS_READY → OPTION_SELECTED
                   ↑                     │
                   └── revised response ─┘
```

Synthesis requires all required categories from every required contributor.
Selection requires every required confirmer to explicitly confirm the current
synthesis. Missing responses, modification, dissent and abstention block
selection. A modification request allows a fresh synthesis; its new ID requires
fresh confirmations. The original contributions and earlier syntheses are
preserved. Confirmation changes are preserved in the event log. Reopening
retains source contributions, clears the active synthesis and outcome, and
allows additions. Cancellation is terminal. Closing without agreement and
selection can be reopened by an actor with explicit permission.

The initial confirmation policy is unanimity over the configured confirmer
set. Selection authority is a permission. `decide` accepts an optional host
selection veto for additional constraints; it cannot bypass confirmation.
Voting, consent thresholds, dynamic membership and policy migrations are
future protocol work, not supported features in this release.

## Optional providers

`@civic-ledger/multi-party-agreements/providers` exports `SynthesisProvider`, `manualProvider`,
`modelProvider`, and `generateSynthesis`. The core never chooses a model or sends
data on its own. A host must supply the transport to `modelProvider`. The local
web server's optional OpenAI transport is separate in `web/ai.mjs`; credentials
are never bundled. Its prompt treats
participant content as untrusted data. All provider output is validated for
structure, bounded sizes, source references, coverage and condition tracing
before it can be submitted as a synthesis command. Model-generated artifacts
cannot contain approvals or actor confirmations.

Hosts are responsible for visibility, redaction, model output faithfulness,
provider disclosure, retention, prompt-injection controls, and telemetry.
This prototype does not claim that source-ID coverage proves semantic coverage
or that model outputs are safe merely because they pass structural validation.

## Civic Ledger integration and scope

`app/lib/high-risk-policy.ts` maps civic E/C/S statuses into the shared gates and
uses shared contribution readiness and text validation. `app/lib/case-ai.ts`
uses the shared confirmation gate. Civic roles, risk floors, private guided
chats, authorization, database writes, notifications and agreement formation
remain in the host. This extraction deliberately avoids migrating its persisted
sessions or model schema; the app does not yet use the new event reducer.

Protocol schema publication, signed/hash-linked logs, migration tooling,
hosted multi-device access, verified real-world identity, guided participant chat,
and broader policy support remain on the
repository extraction roadmap. The library supports deliberation; it does not
guarantee fairness, consensus, legal validity or a good outcome.
