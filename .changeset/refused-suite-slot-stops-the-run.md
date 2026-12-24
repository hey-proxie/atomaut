---
"atomaut": patch
---

A test run whose suite slot is refused because `ionice` failed now stops and prints the refusal. It used to run anyway, green, at normal I/O priority.
