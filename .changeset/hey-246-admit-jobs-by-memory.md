---
"atomaut": patch
---

A run's parallel jobs are admitted by memory (HEY-246). `atomaut budget run` cuts the jobs a command declares to what the free memory less the reserve holds at its per-job memory (named, or measured by command name; peaks now record their jobs), tells the command the number on stderr and in `$ATOMAUT_BUDGET_JOBS`, and does the same on a board that does not answer. The pressure relief never freezes a run that drives the fleet (`fleet:<script>`, the fleet client, a declared fleet job wait; protected 10 minutes) and freezes the largest other run by memory and swap. The board's minute pass also ends the processes a finished run left in its deleted worktree, found by working directory.
