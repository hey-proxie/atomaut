---
"agent-org": patch
---

On a ticket-only host (a `tickets` block, no `primary`, no projects), a message forwarded to the `liaison` is now typed into the seat in the host's herdr session, and `chairman:reply` sends its answer through the provider named in `tickets.messaging`. Before, the listener's real queue threw when it was loaded there (it read the project's roster when imported), the liaison would have been cleared before every order, and `chairman:reply` refused with "messaging is OFF" because it read only `project.json`. The tool now ships the roster of a ticket-only host, which marks the liaison a persistent seat. A reply there cannot read a row or a pull request, so it refuses `{{issue:…}}`, `{{pr:…}}` and the other tracker placeholders by name. A project host reads what it read before.
