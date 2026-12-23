---
"atomaut": minor
---

A machine now gets only the units its mode uses. `mode` in the host file (`"org"` or `"tickets"`) decides; without it, a machine with a `tickets` block, no wake ledger and no herdr `org` session is a `tickets` one. On such a machine the next update removes the org's units (the work tick, the trace jobs and their server, the chairman watcher, the reports, the OTel receiver), saying `REMOVED <unit>: <reason>` and keeping a copy of each. Every update now also removes a unit of the tool's own that the machine's settings no longer ask for. A new org machine that has never woken a seat must set `"mode": "org"`. The monitoring stack no longer expects `board-report`, `manager-spend-post`, `confidence-post` or `trace-weekly` to run: run the store's install again to drop those alerts (HEY-296).
