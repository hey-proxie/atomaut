---
"atomaut": patch
---

A worker can wait on a fleet lease instead of a whole ticket (HEY-248, step 2 of 3). `waitingOn` takes `{ "fleetLease": "<holder or label>" }`, over when no lease in `lease list --json` has that exact holder or label, and `{ "fleet": "free" }`, over when no `capture` or `maintain` lease is held (`read` leases are shared). The board reads the listing through `tickets.fleetCommand`, keeps the run in its pane, wakes it once, and treats a listing it cannot read as pending, never ended. The worker's brief, `docs/wake-on-event.md` and the run Timeline name both items.
