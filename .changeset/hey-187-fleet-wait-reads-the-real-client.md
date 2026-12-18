---
"agent-org": patch
---

A run's declared wait on a fleet job now ends when the job does (HEY-187). The board read the job with a bare `fleet` on its own `PATH`, which the job service's real client (`pnpm run fleet --` in a checkout) is not, so every read was unreadable and the run idled to its deadline. `tickets.fleetCommand` names the client as an argv list (`["fleet"]` by default), a banner before the JSON is read past, and an item unreadable on three reads in a row is said once in the board's log, naming the setting. The declared time stays the upper bound.
