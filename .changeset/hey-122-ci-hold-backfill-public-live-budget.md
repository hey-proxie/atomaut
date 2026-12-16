---
"agent-org": patch
---

The CI-spend hold no longer stops a run for old CI read late, holds one ticket at most once in 30 minutes, and only warns when every repository of the run is public (`tickets.ciHoldPublic: true` holds those too). `tickets.ciBudgetMinutes` is now read on each sweep, so a change needs no restart.
