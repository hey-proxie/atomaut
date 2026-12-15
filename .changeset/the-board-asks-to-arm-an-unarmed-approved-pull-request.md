---
"agent-org": patch
---

The board asks the arm bot to arm a finished run's pull request that has been approved and green for 15 minutes with auto-merge off and out of the merge queue, once for each head, where the repository has a merge flow. The `unrouted-human-wait` signal counts that wait from the ask, so it fires only when the ask has not armed the pull request within 30 minutes.
