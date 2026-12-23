---
"atomaut": patch
---

A run that crashed and is retried, by a person or by the board, keeps what it was queued for: a pass of a repeating step is still that pass, and a run queued for what remains of a merged partial one is still told to build only that, and is taken off the queue when its ticket is Canceled or a duplicate.
