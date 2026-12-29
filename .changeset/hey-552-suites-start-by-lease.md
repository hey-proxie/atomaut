---
"atomaut": patch
---

How many test suites run at once on a host now follows its free cores and memory, not a fixed two (HEY-552). A suite starts when the job server leases it at least 3 cores and its memory on a host under no pressure, the first asked first, and prints why it waits until then. An `rstest run` of 1 to 4 named test files takes no slot and never waits for a suite.

`atomaut_suite_slots_total` is now how many suites the host's cores hold at their least, not a limit, and only slot numbers that have been used have `atomaut_suite_slot_*{slot=...}` series. While it waits, a run no longer prints `all 2 slots for a full test suite on this host are held` but the job server's reason.

A suite books the peak its command has learnt plus at most 100 MB for each worker above those that made it, not that peak times its cores, and no cores are kept for a run that is short of memory.
