---
"agent-org": minor
---

New command `agent-org ticket:card <KEY> [--json]`: prints the status the board shows on a ticket's card and the line under it, such as what the run waits on,, read from the queue file, with no board key and without writing anything. A verifier run's brief names it, and the run is given the board's host file so it reads that board's queue.
