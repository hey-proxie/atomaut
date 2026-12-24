---
"atomaut": patch
---

A merged pull request that was one part of a plan step (its body has `Part-of: step K of M` and a `Partial:` line that does not finish step K) now queues step K again, with its own brief and card line, instead of leaving the run as Needs you.
