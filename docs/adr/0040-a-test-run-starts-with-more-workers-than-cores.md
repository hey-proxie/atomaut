# A test run starts with more workers than cores, and its quota limits it

A test runner settles its worker count once, from the cores it sees as it starts. On 2026-12-28 two runs that started on a full host kept 1 worker for 25 and 15 minutes while 5 cores were free. Such a run now starts with as many workers as it may ever use, bounded by the memory booked for all of them, and its scope's CPU quota holds it to the cores of its lease. The board raises and lowers that lease itself at each look, by the rules for elastic leases (ADR 0028, ADR 0036), but never below what the run started with unless it named a smaller `--min-jobs`, or named no cores and does not use them (ADR 0041). A wide lease's memory is booked for all its workers, so growing it takes no memory.

## Measured

2026-12-28, HEY-528, on `ai-server` while calm: 221 unit test files of this repository under a 4-job, 10 GB lease, each run in a scope with a quota of that many cores. Two runs of each. Time is what rstest says the run took, without its wait for a suite slot.

| Workers at cores | Run 1 | Run 2 | Peak memory |
| --- | --- | --- | --- |
| 1 at 1 | 72.1 s | 77.3 s | 0.72 and 0.73 GiB |
| 8 at 1 | 87.6 s | 94.2 s | 1.43 and 1.50 GiB |
| 8 at 2 | 40.5 s | 46.1 s | 1.54 and 1.60 GiB |
| 8 at 4 | 21.1 s | 21.3 s | 1.65 and 1.62 GiB |

Every run passed. 8 workers on 1 core took 1.22 times as long as 1 worker, under the limit of 1.25 the plan set, and held no more memory at 1 core than at 4. So the number of workers at a start has no limit of its own.

## Considered options

- **Wait for a fair share before the start.** The worker count then fits the cores, but a run on a host that stays full waits for nothing, and one that starts small stays small.
- **Have the runner ask for its share between test files, as break-check does between copies.** It would fit best, but rstest and `node --test` cannot change their pool while they run.
- **Add each runner's worker flag to the command.** It needs a list of runners and their flags, and changes words that the caller wrote.
- **Start every command this way.** A reading with more browsers than cores can time out and give a wrong result, so other commands ask for it with `--wide`.

## Consequences

- A run on a full host is allowed the memory of all its workers, though it has cores for few of them. Giving cores back frees no memory, so an ask that waits for memory gets nothing from such a lease.
- For its first 10 seconds a run may use more cores than its lease, so that its runner sees them. Its low CPU weight lets other work go first.
- `$ATOMAUT_BUDGET_JOBS` says how many workers to start. For such a run that can be more than the cores it holds.
- Many workers on few cores raise the kernel's CPU pressure figure. At 80% processor use or more, the host then reads as busy sooner.
- Tests with tight time limits run slower while the run has few cores, and may fail for that.

## A run starts several workers though memory holds one job (HEY-552)

A job of a command is booked the memory of its measured runs for each, so on a host short of memory a test run was booked one job, started one worker, and kept that pool of one for its whole run while cores came free. On 2026-12-28 two such runs held both suite slots with 11 of 16 cores free, one of them for over 25 minutes. A wide run now has 4 workers, or a smaller `--jobs`, wherever the free memory holds what the added ones are booked (0.25 GiB each) beside its one job, which count as no jobs when its memory is learnt, and `check:changed` and both rstest configs start them. On 974 tests of this repository 1, 4 and 8 workers took 25, 8 and 7 s and peaked at 513, 715 and 1032 MiB.

Batches that ask for the cores before each would not fit, since rstest cannot change its pool while it runs, and a least number of cores would hold a run back while the host could run it.

A run that is booked by its workers (HEY-560, [ADR 0035](0035-a-lease-is-booked-at-its-peak-and-capped-by-its-name.md)) is given no added worker: that rule books each worker more at the same 0.25 GB. Workers are still added to a run whose history says no jobs or that has none.
