---
"agent-org": patch
---

A host file with a `tickets` block, no `primary` and no projects is now a ticket-only host in every command, not only in a ticket run. Before, `agent-org update` failed its host install step with ``field `primary` REFUSED: it is missing`` and `messaging:listen` died the same way, because the file counted as ticket-only only while `AGENT_ORG_TICKET` was set. The host install now says `host install: nothing installed, this is a ticket-only host` and passes, and `messaging:listen` answers `messaging: OFF` until the host has a place to read messaging from. A row-mode host file with no `primary` still refuses as before.
