---
"agent-org": patch
---

A planner's round (the round cap, or a stand-off) no longer marks a changed ticket as briefed (HEY-195). Preparing the round, or telling it of a change while it ran, moved the run's record of the text its worker was briefed with, so the worker round after it saw no difference: its brief did not open with the change, no Decisions mark was left for the Stop hook, and it did not take a Decisions round's place. The planner's round now leaves that record as it was, and a running planner's round is not told of a ticket change.
