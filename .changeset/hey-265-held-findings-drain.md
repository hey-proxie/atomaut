---
"atomaut": patch
---

Findings held by the daily cap are now filed by themselves as the cap has room, released ones first, then by severity and age, and the findings of runs that left the queue are no longer lost. One defect found by several workers is one ticket, and one that an open ticket already says is joined to it. A worker marks a finding with `severity`, and may name a `step` that the board drops the finding for once it has happened. A released request to the ticket writer waits its turn and is listed as waiting for the writer. `needs_attention` says when more than 15 groups are held or the oldest has waited over 24 hours, and lists findings waiting last. `filing_release` and `filing_dismiss` take several `ids`.
