---
"atomaut": patch
---

A run that declared a wait with an `until` on something other than the review is no longer replaced or put in Needs you when a review asking for changes on its pull request turns an hour old. It stays Waiting until the wait is over, and may move the `until` later at most three times for one review without a push or a reply.
