# Security policy

## Supported scope

Only the current experimental development version is maintained. There is no
stable supported release or production support commitment yet. The library is
not an identity service, legal signature system, bank, payment processor or
escrow. The reference app is a loopback-only local prototype.

## Reporting

This source candidate does not yet have a public repository or a configured
private reporting channel. Before publication, the repository owner must enable
GitHub private vulnerability reporting (or name another verified private channel)
and update this section with the actual location. Do not invent or rely on a
placeholder email address. Do not post credentials, access links, private records
or exploit details in public issues. Until a channel exists, keep a finding
private and contact the party that supplied this source candidate directly.

No response-time SLA is promised. Once maintainers and a private channel are
established, reports should include a minimal synthetic reproduction, affected
version, impact and any proposed mitigation.

## Integration boundaries

Hosts authenticate actors and atomically persist events with version checks.
`apply` and `project` consume trusted accepted events; they are not validators for
hostile imported logs. Protect event creation and storage, and never treat a
client-supplied actor ID as authenticated identity.

The core's source-ID and concern-coverage validators do not establish semantic
truth, fairness, adequate mitigation or legal agreement. AI output is untrusted.
A model can produce misleading prose that satisfies the structural schema.
Human review and appropriate domain controls remain necessary.

Reference-app participant links are bearer credentials for declared roles. They
do not independently verify a real-world person. Protect `.data/`, `.env`,
exports and backups; the local store is not encrypted or tamper-evident. Do not
expose this reference server to a public network. It has no public-facing abuse,
retention or multi-process consistency controls.

AI is optional. Explicit actions send the disclosed active record to the selected
provider; credentials stay in server memory or the host's local configuration.
Do not put keys into client code, telemetry, events or release archives. Provider
retention and confidential-input handling are host responsibilities.

See [the threat model](docs/THREAT_MODEL.md) for controls and known gaps.
