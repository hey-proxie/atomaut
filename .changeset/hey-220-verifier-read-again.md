---
"atomaut": patch
---

A verifier run can now end an After-merge check on `read-again` (HEY-220), for a line whose data does not cover enough yet ("if it covers fewer than 7 days, read it again later"). The check stays open and files nothing, and is due again at the run's `readAgainAt`, held to between 1 hour and 7 days from now; after 3 reads again the board closes it failed and files the usual follow-up.
