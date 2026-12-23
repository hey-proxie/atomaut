---
"atomaut": patch
---

On a host whose `events.source` is `webhook`, the ticket board reads a pull request as soon as the receiver stores a delivery about it, and records a merge at once. Its timers are unchanged. The receiver keeps its queue under about 32 MB in two files.
