---
"agent-org": patch
---

A worker's brief (and a review round's) and the planner's briefs carry an evidence time budget (HEY-114): a measurement expected to take more than 45 minutes has a stop rule, runs in parallel or in CI, and says its duration and stop rule in its `working` outcome's reason; a ticket's "N runs" is a maximum. `needs_attention` lists a running run whose declared `until` is more than 60 minutes ahead as a `long-wait` item, a question for a person and not a stall.
