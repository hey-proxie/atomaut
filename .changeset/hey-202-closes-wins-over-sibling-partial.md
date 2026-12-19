---
"agent-org": patch
---

A run's merged `Closes` now wins over a sibling pull request's `Partial: step N of M` (HEY-202). When one run merged two pull requests that said `Partial: step 1 of 2` and a third that said `Closes`, the board read the first step-naming `Partial:` before it looked for the close, put the completed ticket back In Progress and queued a run with nothing to build. A body that closes the ticket now decides across the run's bodies. Within one body, a step-naming `Partial:` beside `Closes` still reads as it did.
