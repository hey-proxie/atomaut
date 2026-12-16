---
"agent-org": patch
---

The board now reads the host's pressure (PSI), memory, load and each run's use every five seconds, learns the memory and CPU peak of each kind of run and each named heavy command, and serves a live budget on `<stateDir>/jobserver.sock` (HEY-143, step 1 of 3).

New: `agent-org budget`, with `acquire`, `release` and `run --name=<what> -- <command>`; the `budget` tool of `agent-org mcp`; and `GET /api/budget`. What the board starts, and each run's memory cap, are unchanged.
