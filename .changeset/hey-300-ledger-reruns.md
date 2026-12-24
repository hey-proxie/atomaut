---
"atomaut": patch
---

The CI minutes ledger now counts a re-run of a workflow: the minutes of a later attempt reach the daily and weekly totals, and those of the earlier attempts are not counted again. A run counted before this release adds nothing for the attempts it has when the ledger first sees it again.
