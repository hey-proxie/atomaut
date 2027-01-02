---
"atomaut": minor
---

The board can start a triage run of its held findings by itself (`tickets.triage`, off by default): it judges them against the goal you state, records what it would file and close, and changes nothing. A run's lines are `board_log(kind: "triage")`.
