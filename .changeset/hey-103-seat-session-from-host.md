---
"agent-org": patch
---

On a ticket-only host, `interrupt:session`, `prompt:session` and the listener's live delivery and early drain address the herdr session the board's seats live in, `tickets.herdrSession` (`tickets` when the key is absent), instead of `org`. A project host, and a run with no `$AGENT_ORG_HOST`, keep `org`. A host file that is set but cannot be read refuses, naming the path, rather than typing into a guessed session.
