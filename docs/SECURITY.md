# Security and privacy

This is a browser-only demonstration. It has no security controls suitable for real use.

## Safeguards working in the demonstration

- No passwords, keys or secrets are in the code.
- The app loads no outside scripts, fonts, maps or APIs.
- All data is synthetic. No field asks for a name, phone number, address or record number. The handover does hold clinical signs, so with real patients it would be health data.
- Clinical, capacity and destination rules are enforced by one coordinator and covered by tests.

## Limits enforced only in the browser

These shape the demonstration. They are not security controls, and anyone can bypass them.

- The role menu is not sign-in. Anyone can pick any role.
- Exports and the copilot are limited by role, but the full data is still in the browser.
- The Hospital Desk shows one hospital, but anyone can switch to another.
- A person ticks that they are authorised to confirm an exception. The app cannot check it.
- Data is kept in localStorage, unencrypted. Anyone using that browser can read, change or delete it, including the event log.
- Downloaded reports are ordinary unencrypted files. The app cannot recall them.

No encryption, regulatory compliance or penetration testing is claimed.

## Controls required for production

None of these are built.

| Area | Requirement |
|---|---|
| Authentication | Server-side sign-in for named staff, with strong second factors and quick shift handover |
| Access control | Server-side roles. A hospital sees only its own requests. A crew sees only its own incidents |
| Transport | TLS everywhere, with secure session handling |
| Validation | The server checks every command and recalculates every rule |
| Concurrency | Database transactions, so two answers at the same moment cannot conflict |
| Rate limiting | On sign-in and on requests |
| Audit | Append-only storage with tamper detection and access logs |
| Data protection | Minimal fields, encryption at rest, agreed retention and deletion, legal review |
| Availability | Monitoring, backups, and a phone procedure that works when the system is down |
| Assurance | Threat model, dependency scanning and an independent security test |
