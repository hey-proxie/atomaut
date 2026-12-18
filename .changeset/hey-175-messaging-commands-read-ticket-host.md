---
"agent-org": patch
---

On a ticket-only host, `messaging:check`, `messaging:pair`, `chairman:queue`, `chairman:watch` and `chairman:reply` read the host's messaging from `tickets.messaging` of its host file, found as the listener finds it, and no longer through a `.agent-org/project.json` in the current directory (HEY-175). `chairman:record`, `route-guard.ts --post` and `decision-confidence-post.ts` refuse there by name. A project host behaves as before.
