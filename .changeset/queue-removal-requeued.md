---
"atomaut": patch
---

A followed pull request (`follow_pr`) that the merge queue throws out for failed checks is now listed in `needs_attention` with the failed job and first failing test, and queued again once. A run's pull request whose re-arm armed nothing is asked for once more after 10 minutes.
