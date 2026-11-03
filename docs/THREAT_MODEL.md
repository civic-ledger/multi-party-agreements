# Threat model and assumptions

## Protected material and trust boundaries

The system handles participant source contributions, derived artifacts, human
responses, agreement terms, optional evidence references and bearer access links.
A host may also possess a provider credential. These have different authorities:
a model proposes prose, a participant acts under host-authenticated identity,
a host persists events, and a verifier attests domain evidence.

The reducer assumes that state and accepted stored events are trusted. Clients
and model artifacts are untrusted. The reference host and its local filesystem
operator are trusted; it does not defend against an administrator editing the
store. Local release checks concern source distribution, not event integrity.

| Threat                                     | Implemented control                                                                                        | Residual risk / host work                                                                                    |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A model fabricates approval                | Strict artifact fields, source checks, explicit human confirmation and selection commands                  | Prose can be misleading; semantic review is still required.                                                  |
| Prompt injection in participant content    | Inputs are described as untrusted; synthesis path executes no model tools; validate output                 | Prompt instructions are not a security boundary; there is no formal injection-resistance claim.              |
| A source or concern disappears             | Stable original contributions, source coverage and addressed/unresolved checks                             | Referencing a source does not prove its meaning was preserved.                                               |
| A client impersonates another participant  | Host authentication contract; scoped role tokens in shared reference mode; server-assigned actor           | Bearer link possession is not real-world identity; sharing a link shares its authority.                      |
| Stale or concurrent acceptance             | Expected version checks, per-workspace serialization, synthesis IDs and agreement revisions                | Reference storage is single-process; production needs transactional durable storage and contention handling. |
| Old offer appears to cover a target        | Expiry checks, separate stage totals, verified reservation gate and dependency impacts                     | A verification attestation is not bank custody or proof of external financial truth.                         |
| Terms change after parties accept          | Immutable offer snapshots, invalidated agreement acceptance and explicit reconfirmation                    | Legal interpretation, disputes, corrections and partial delivery need domain-specific work.                  |
| A replayed or forged event bypasses policy | Trusted-event boundary; shared reference imports revalidate commands                                       | `apply` itself does not revalidate hostile event payloads. No signed or hash-linked log is provided.         |
| Credential/data leaks in a source release  | Allowlisted package/source export, ignored local storage, text checks and synthetic canary packaging tests | Guards are deliberately narrow; maintainers must review source rights and actual artifact contents.          |
| A web page abuses local mutation endpoints | Host/origin/content-type checks, loopback bind, CSP and participant authorization                          | Same-machine users and server operators remain trusted. No public-host abuse protection exists.              |
| Provider error exposes confidential data   | Bounded generic errors and no raw provider error logging                                                   | Provider retention, endpoint handling and account controls are outside the core.                             |

## Current privacy limits

All authorized parties in the shared reference workspace can read its records.
There is no per-contribution confidential visibility, field-level redaction,
retention scheduler, encrypted storage or automatic deletion of exports/backups.
The local page uses browser storage; the shared mode uses local server storage.
A host needing different disclosure boundaries must implement them before use.

AI is optional and invoked explicitly. The reference app explains which active
record it sends. It uses `store: false` on the OpenAI request, which does not by
itself establish zero retention. Model evaluation and provider compliance are
not established by the synthetic transport tests.

## Before network deployment

The distributed reference server is intentionally loopback-only. A production
host needs authenticated identities, HTTPS, transactional persistence, suitable
access/visibility rules, rate and resource limits, operational monitoring,
backup/restore and deletion policies, incident ownership and domain review.
Those are missing capabilities, not features asserted by this candidate.
