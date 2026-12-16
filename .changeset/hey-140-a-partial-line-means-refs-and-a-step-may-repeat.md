---
"agent-org": patch
---

A pull request whose body has a `Partial:` line is no longer reviewed as the closing one: the reviewer is told `Refs`, is not to block it for a Done-when line the `Partial:` line leaves for later, and puts the ticket's Decisions above that word. A `Partial:` line that says the ticket completes once the pull requests have merged, or that nothing remains, still asks for `Closes` on the last to merge. A plan step can now repeat, such as an open-ended loop: word each pass's `Partial:` line `pass <N> of step <S> (repeats)`. A merged pass queues nothing, leaves the plan where it is and reads Waiting, not Needs you, while the run is live; one that then has no new event for `tickets.stallTimeoutHours.run` is listed as `stalled`.
