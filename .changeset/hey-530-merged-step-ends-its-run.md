---
"atomaut": patch
---

A run whose pull request merged while it worked may end as `ready-pr` with no paperwork asked of it, its worker is told the wait is over, and the next plan step is queued at once. A step the run's outcome says is finished is no longer sent back, and a ticket waiting for the merged step's branch is freed.
