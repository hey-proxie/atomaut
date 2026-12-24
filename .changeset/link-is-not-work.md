---
"atomaut": patch
---

A `blocks` or `related` link the board records or removes is no longer read as a decision about the worker's work: it starts no round, holds no pull request, plans no queued run again and starts no re-review. It is recorded in the Decisions on one line, as `Linked: <KEY> <relation> <OTHER>: <reason>` or `Unlinked: ...`. A decision a person writes, and a `duplicate` link or its removal, still start a round. A pull request that has already merged is never held from the merge queue.
