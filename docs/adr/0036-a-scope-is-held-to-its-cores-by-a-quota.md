# A scope is held to its cores by a quota

A command was told how many jobs it may run and nothing held it to them, so a program that sizes itself from the machine took cores that others had booked (ADR 0029 accepted this). Each run's scope and each leased command's scope now has a CPU quota: its share, and an equal part of the cores that no lease holds. A bare command in a run has a share of one core. `budget run` sets the first quota, so the program sees it as it starts, and the board sets it again at each look.

## Considered options

- **Processor affinity.** Python's `sched_getaffinity` follows it, and it protects booked work better on few cores. But the board would have to name cores for every command, and widening an elastic one means changing each live process. `cpuset`, which works on a whole scope, needs root to delegate.
- **CPU weight.** It leaves idle cores free by itself, but booked work kept only 70% of its share beside 16 busy processes on 4 CPUs.
- **Running a bare command through the budget.** It would mean rewriting shell commands, and would miss one started inside a script.

## Consequences

- The kernel counts a throttled task as waiting for a CPU, so one held command can bring `cpu some` over 90% while cores are idle. The rule for runs held to a share (HEY-451) leaves that out while under 80% of the processors are in use. At or above 80% it counts, and the host is called busy.
- The pressure watch leaves out the waiting a quota explains (each scope's throttled share, taken off its own `cpu some` and off the host's), so it stops no command for it, while the host is still called busy (HEY-624).
- Node's `os.availableParallelism()` gives the quota, not the host. Code that runs inside a run and wants the host's cores must read `os.cpus().length`.
- A program that reads `os.cpus()`, `sched_getaffinity` or `nproc` still sees the whole machine. It is held to its share, but starts more processes than it needs.
- An elastic command starts without a quota and gets one at the board's next look, so that a pool sized at its start can still grow.
- While the board is away the quotas stay as they were last written.
- While an ask waits for cores nothing is free, so every scope is held to its share. An ask short of memory does not count: no core frees memory, and on 2026-12-29 four such asks held a whole test run to one core for over 20 minutes beside 10 idle ones.
- When the host is full, an agent shares its run's one core with a bare command it started. [ADR 0053](0053-a-runs-bare-commands-have-a-scope-beside-the-runs.md) ends this for a run with a bare scope.
- A command that makes scopes of its own is outside its scope's quota, so it must divide the quota among them, as break-check does among its copies, and name each after its own scope (HEY-501).
- A command that named no cores gives back those it does not use, and its quota follows ([ADR 0041](0041-cores-a-command-did-not-name-go-back-while-it-runs.md)).
- The quota holds a scope's share; the CPU weight only orders who yields while cores are fought for. Checks have a low one.

- A recognised test run is started with more workers than cores, and this quota is what holds it to its lease ([ADR 0040](0040-a-test-run-starts-with-more-workers-than-cores.md)). Its quota is left alone for its first 10 seconds.

## Measured on agents

2026-12-27, release v0.491.1, from the monitoring store on `ai-server` (HEY-504, for the After-merge line of HEY-501).

- **Run:** `agent-org-run-A11_1068-cmd-17984020386083628005`, started 20:07:18Z: `break-check -- node --test "src/checkout-follow/*.test.ts" src/control-owned/no-scheduled-install.test.ts`, on `a11ign/control`.
- **Copies live at once:** 5. **The lease's jobs:** 5, from the gauge `atomaut_cores_leased`. The gauge is of the whole host, and a second break check was live from 20:08:05Z.
- **Cores its copies used together:** 2.54 in the heaviest 30 s window with no other break check's copy live, from 20:07:52.86Z. Each copy's CPU time times the part of its life inside the window, summed and divided by 30. Another check can only take processor time away from these copies, so it cannot make a check that went over its booking look like one that stayed within it by more than the wait it causes.
- **1-minute load:** 7.8 before the run, 10.5 to 23.0 from the window's start to 60 s after its end. It is of the whole host and counts every run, and a second break check was live from 20:08:05Z.
- **Result: passed.** The limit is 1.1 times the jobs, 5.5 cores. The copies are named after the lease's scope.

The copies used just over half of the lease's jobs. This reading shows that they stayed within what was booked, not that the quota held copies that wanted more.
