---
"atomaut": patch
---

`atomaut break-check` tries at most 15 faults instead of 60 where a project sets no number, and a worker runs the whole check once for a pull request: after that only the faults that were not caught. On 1 January break checks held runs for 52 hours over two boards.
