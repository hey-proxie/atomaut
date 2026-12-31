---
"atomaut": patch
---

A busy disk no longer holds the board after a restart either: the first pass, which reads each run's plan to refresh its recorded steps, now reads without waiting on the board's thread.
