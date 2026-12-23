---
"atomaut": patch
---

The operator run's records are kept in the board's database (`board.db`, table `operator_runs`), a row for each run, instead of `operator-runs.json`, which was rewritten whole for each run. The first operator turn moves the file's runs in and leaves the file as it is. `docs/guide/troubleshooting.md`, "The board's state and its files", says how to print them and what a step back to an older release does.
