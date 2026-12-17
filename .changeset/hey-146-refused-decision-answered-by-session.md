---
"agent-org": patch
---

A `needs a decision` the verdict door refused (a second review at an equal patch) is now answered by the session's answer to the ask, as a change to the ticket's Decisions already answered it (HEY-146). Over a standing block, the answer starts one re-review that quotes it and counts no round. After a rebase that keeps the patch, it ends the hold and starts a fresh reviewer briefed as the block's re-review, with the answer. The board times the ask (`askedAt` on the head's look), and only an answer newer than the ask counts. The re-review prompt names the block it answers by the commit the block is at, which after a rebase is not the head's, so the door accepts the approval.
