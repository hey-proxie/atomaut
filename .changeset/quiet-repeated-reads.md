---
"atomaut": patch
---

A read of GitHub or Linear that the board asks again by itself is no longer an error when it fails once. It is logged as information, becomes one error once it has failed for ten minutes, and one more line says when it answers. While a service answers nothing, that is one line for the outage, not one for each run and repository. A failing job's log that GitHub does not answer for is read again before a worker is asked. Writes that are refused, and reads that nothing repeats, stay errors. The code host contract is 5.10: `readCheckLog` takes an optional `onNoAnswer`, and `sweepRetargets` an optional `onUnread`.
