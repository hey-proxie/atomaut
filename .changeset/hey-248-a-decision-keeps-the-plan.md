---
"atomaut": patch
---

A decision added to a ticket no longer forces a re-plan of a run that has merged a plan step (HEY-248, step 3 of 3): when only the ticket's `Decisions` changed, the run starts its next step on the plan it has, and its card shows no stale mark. A decision that starts with `Re-plan` (`Re-plan: drop step 3`), a change outside the Decisions, and a run with no merged step re-plan as before. Remove then Queue keeps the run's merged steps, which the `removed` run-log event now carries.
