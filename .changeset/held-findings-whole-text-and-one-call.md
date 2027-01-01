---
"atomaut": minor
---

`filings` with `detail: true` gives each held finding's whole text, severity and repository, and takes `ids`. `file_ticket` and `add_decision` take `findings`, which go into the ticket whole and leave the queue naming it, and stay held when the write fails. `check_in` says how many findings are held, how many are silent failures or defects, and how old the oldest of those is. `filing_merge` into a ticket's key takes one id.
