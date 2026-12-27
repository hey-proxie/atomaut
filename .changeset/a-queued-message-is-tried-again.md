---
"atomaut": patch
---

A chat message queued for a busy liaison is tried again every minute until it is delivered. Before, the listener waited once, for at most ten minutes, and left the message to the row-mode tick, which no host runs: it then lay in the queue until the next message came. A restart of the listener no longer loses the wait either.
