---
"atomaut": patch
---

The watchdog and the local budget estimate (used when the board does not answer) no longer call a host busy for the load of a run held to its own cores. Each reads `/proc/stat` twice, 2 s apart, only when the load is past the cores or `cpu some` is at its mark, so either may take 2 s longer then. A caller that asks the estimate twice, such as a trace lease on a board that does not answer, waits each time.
