---
"atomaut": patch
---

`check_in` lists the approved pull requests that are neither armed nor in the merge queue, and `pr` says when the queue last removed one, why, and what failed in that queue run. Both name an approved pull request whose head has had no check run for over 5 minutes, and `pr` says when the queue run built an older head.
