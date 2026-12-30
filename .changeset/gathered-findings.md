---
"atomaut": minor
---

`tickets.filing.gather` holds findings of one kind for a rule instead of filing them one by one: they are listed under the rule's name by `filings`, counted by `needs_attention` and `check_in`, and settled with `filing_merge`. A finding's ticket also says how old it is once it is older than `tickets.filing.staleDays` (2 by default).
