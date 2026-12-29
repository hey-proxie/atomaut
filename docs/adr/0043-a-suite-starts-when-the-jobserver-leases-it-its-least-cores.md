# A suite starts when the jobserver leases it its least cores

A host ran at most two test suites at a time, a number older than the jobserver, and on 2026-12-28 runs on ai-server waited about 390 minutes of a day for a slot while 4 or more cores were free. A suite now starts when the jobserver can lease it at least 3 cores and its memory on a host that is not under pressure, and suites are served in the order they asked. A slot is still a lock the kernel holds, but it only records a suite that runs: there is always a free one.

This replaces the wait for a slot in ADR 0038 and ADR 0042. That a run which waits holds no cores still stands.

## Considered options

- **A larger fixed count.** Simple, but it is wrong again on the next host, and it knows nothing of memory, which is what can stop the host.
- **A count worked out from the cores.** It follows the host, but it stays a second queue beside the jobserver's, and the two can disagree.
- **No slots at all.** The lease would be enough to start. But the kernel frees a lock however its holder ends, and the 60-minute ceiling, the end of idle runs and the figures are built on it.
- **Let a smaller suite pass one that does not fit.** Fewer cores stand idle, but a large suite could wait for ever.

## Consequences

- Memory decides how many suites run, so a run can still wait while cores are free. It says so.
- What a suite holds above 3 cores is lent, and goes back at the next look when another run waits.
- ADR 0042 kept slots apart from the jobserver because they had to work while the board is away. A run now decides from the host's own figures then, and is less exact: it counts every running suite as 3 cores.
- A run of 1 to 4 named test files takes no slot, so many of them at once are limited only by the cores of their own runs.
- Tests now run beside more suites than one, so a test with a tight time limit may fail where it passed before.
- A suite books the whole total its command was measured to take, plus at most 100 MB for each worker above those that made that peak, and never that total times its cores: memory hardly follows the cores (974 tests took 513 MiB with 1 worker and 1032 MiB with 8), and booking it per core made every suite ask for 13 GB, so they ran one at a time. Its hard cap (`MemoryMax`) is what it was.
- No cores are kept for an ask that is short of memory, and no running lease gives cores back for it. Among suites the turn still holds: one passed over for 5 minutes is not passed again while its memory is coming free.
