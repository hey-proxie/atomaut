---
"agent-org": minor
---

A merged pull request now updates its run (HEY-171). The board asks the code host about a finished run's pull request the tracker still reads as open, adds the merge commit and time to the run log's `merged` event, and writes `merged` and `closed` lists into the run's `outcome.json`; the `ticket` tool reads `ready-pr, then merged #121 at 11:42Z (abc1234)`. A ticket the board saw blocked is queued by itself, planned first, once its last blocker is done, unless a person parked it (`queued by=board reason=unblocked`), and `needs_attention` lists an `unblocked-idle` ticket whose blockers are all done and which has sat unqueued for more than 15 minutes. The code host contract is 4.12: optional `readPullMerge`.
