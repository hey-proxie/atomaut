---
"atomaut": patch
---

The board no longer raises a process to `oom_score_adj` 500 in a memory-limited scope that a command made for itself; it raises it to 200 at most, so a browser's tab set above the test runner stays the preferred one to end (HEY-673).
