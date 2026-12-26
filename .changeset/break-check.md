---
"atomaut": minor
---

`atomaut break-check [--base origin/main]` makes small faults in the lines a branch changes, one at a time and in a copy of the checkout, runs the tests that reach each file, and prints the faults no test caught. Each run has its own memory and time limit. The repository says which tests reach a file, in `scripts/tests-reaching.ts`.

Monitoring counts no error for a run break-check stopped at its limit. The kernel's memory-kill line of any cgroup is now stored at `info`, and a kill that is not break-check's adds one line at `error` beside it.
