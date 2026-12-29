---
"atomaut": patch
---

`retry` on a run whose plan the board held no longer plans the ticket from nothing (HEY-589). Once a new Decision accepts the plan it is attached with no planner run; otherwise a planner is queued to amend it, with a copy in `previous-plan/`. The answer of `retry` says which.
