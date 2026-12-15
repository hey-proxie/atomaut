---
"agent-org": patch
---

`messaging:listen` on a ticket-only host no longer logs `walk-throughs are off, so a procedure brief is refused: Error: ENOENT ... '.agent-org/project.json'` at every start. A ticket-only host has no `project.json` to name a tracker and no rows to walk a procedure on, so the listener builds no walk-through readers there and says nothing. A host with a project is unchanged.
