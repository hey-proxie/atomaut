# What holds the board thread, and what was done about it (HEY-490)

The board works on one thread. While the drive is busy, a synchronous call on it waits for the drive, and pages, tools and starts wait with it. The journal line `the board thread was held …` names each such call (`ticket-mode/loop-holds/`).

## The trial

`node scripts/hold-trial/hold-trial.ts [--tree <checkout>] [--seconds 60]` starts a throwaway board inside `bwrap`, on generated state of the size of the `agents` board, and adds 5 ms to every synchronous file and SQLite call on the board thread. It refuses to start without the sandbox. Run it through `atomaut budget run`.

The 5 ms is a model, not a measurement of a drive. It counts calls as if each waited, so it overstates the statements of one SQLite transaction, which wait for the drive together at the commit.

| | Before (`main` at f02a18913) | After |
| --- | --- | --- |
| Longest hold | 12,201 ms | 4,386 ms |
| Holds over 1 s | 8 | 1 |

## Each call that held the thread over 200 ms in the trial

| Call | Worst turn before, ms | After | What became of it |
| --- | --- | --- | --- |
| `existsSync`, `stacked-pulls/stack-rebase.ts` | 3,062 | gone | The stack base is read with `node:fs/promises`, and the queue's entry is read again before anything is changed. |
| `unlinkSync`, `run-environment/bounded-removal.ts` | 2,517 | gone | Ended runs' folders and `/tmp` are cleaned with `node:fs/promises`. A run's folder is renamed aside first, so a run that starts again under its name gets a fresh one. |
| `prepare`, `queue-store/database.ts` | 2,036 | 2,036 | **Left.** About 400 statements of one transaction. |
| `run`, `queue-store/database.ts` | 2,034 | 2,034 | **Left**, with the line above. The queue store commits synchronously so that a change is saved when `set` returns (ADR 0024). Its checkpoint, which forces the drive, moved to a thread of its own. |
| `existsSync`, `after-merge/store.ts` | 321 | under 200 | Unchanged: it was over 200 ms only in a turn that no longer happens in the trial. |
| `existsSync` and `readFileSync`, `board-signals/store.ts` | about 220 each (an earlier run) | `existsSync` gone | Written by the shared writer. The read stays synchronous, without asking first whether the file is there. |

## What the live lines named, 14:02Z to 16:20Z on 2026-12-27

| Named on `agents` | Longest, ms | What became of it |
| --- | --- | --- |
| `legacy-temporary.ts` reads | 7,651 | asynchronous |
| `run-isolation.ts` `utimesSync` | 5,700 | asynchronous |
| `board-signals/store.ts`, `reviewer-stall/record.ts`, `wait-days/file.ts`, `host-pressure/resource-use/peaks.ts`, `ci-spend/ledger.ts`, `unrouted-waits/state.ts`, `ticketless-pulls/hand-off-ledger.ts` | 5,728 | written by the shared writer (`lib/state-files/kept-writes.ts`): one after another, in the order asked among these writes |
| `outside-client.ts` `execFile` (the `gh` calls) | 3,025 | programs run through `realExecAsync` start on a thread of their own (`plugins/programs/program-thread.ts`) |
| `ticket-process/record.ts` reads | 2,604 | the board's pass reads with `node:fs/promises` |
| `bounded-removal.ts` `unlinkSync` | 2,333 | asynchronous |
| `queue-store/database.ts` `exec` | 1,629 | the checkpoint runs on a thread of its own; the commit is unchanged |
| `pool-prepare.ts` `writeFileSync` | 1,397 | **Left**: a run's settings file. Writing it asynchronously moved the start of a run into later turns, and ten tests of the pool's order failed. |
| `plugins/linear/calls/call-log.ts` `writeFileSync` | 1,302 | **Left**: a plugin may import only types from the core, so it cannot use the shared writer. |
| `queue-store/files.ts` `renameSync` | 1,142 | **Left**: the queue's `queue.json` export, part of the queue store's synchronous save, which compares the file's identity right after writing it. |

## What later live lines named (HEY-512)

| Named on `agents` | Longest, ms | What became of it |
| --- | --- | --- |
| `pull-merges/outcome-file.ts` `readFileSync` | 24,200 | The pass reads and writes with `node:fs/promises`, one file at a time, and a run whose lists are the ones it last wrote is not read again. After a start each file is read once. A run that starts again waits for a write of its own file. |
| `queue-store/database.ts` `exec` | 2,013 | **Fewer, not gone.** The checkpoint thread itself caused an `fsync` inside `COMMIT`: once it has copied the whole log, the next commit starts the log again and forces the new header to the disk, under `synchronous = NORMAL` too. The thread ran `PASSIVE` each second, so this was up to once a second. It now checkpoints only a log of 16,384 pages (64 MB). One forced write for each restart of the log is left. |

The watch of parked and unreadable runs, which read an outcome file for each such run in every pass, reads with `node:fs/promises` too.

A loss of power may lose the commits the system had not yet written: by default about the last 30 s, where the checkpoint of each second made it about the last second. The database stays whole (ADR 0024). The end of the process loses nothing.

## The release read (HEY-595)

What an idle run still has unmerged is read in its worktrees beside the pass, never in it: asynchronous git calls under `readMs`, and the mark it writes goes through the state writer. It runs once when such a run first blocks a queued one, again when a pull request's state changes, and otherwise at most every 5 minutes while it still blocks one, one read at a time. A tick compares only fields already in memory, and reads no worktree.

## Reads of plan files (HEY-631)

| Named on `agents` | Longest, ms | What became of it |
| --- | --- | --- |
| `pool-ticket-text/plan-file-reading.ts` `readFileSync` | 7,200 | The board lists, reads, copies and moves plan files with `node:fs/promises` (`plan-files.ts`), one file at a time. The first pass after a start waits for the reads of the runs' recorded steps; the thread does not. |

Left synchronous: `currentPlanOf` and `readPlanFile` (`plan-file-reading.ts`), which only the `pr:open` command calls, in a process of its own. `board-thread-sync-guard.test.ts` refuses a board module that imports them.

## The late check-ins of 1 January 2027 (HEY-660)

The check-ins of 10:34, 11:34 and 12:34 UTC that got no answer to `/api/host` within 8 s were answered by the board on `agents`, not the one on `ai-server` the ticket first named.

On `ai-server`, none of the SSH sessions of those three check-ins lasted more than 2.1 s, and its journal has no hold line after 08:43 UTC. The board on `agents` wrote one at each of those seconds:

| Line on `agents`, UTC | Held, ms (processor) | Named |
| --- | --- | --- |
| 10:34:00 | 1,216 (246) | `postMessage` at `board-thread.ts:151` |
| 11:34:00 | 1,162 (485) | `execFile` at `board-routes/host-route.ts:117`, from `service-state.ts:135` |
| 12:34:00 | 1,013 (422) | the same `execFile` |

Between 08:11 and 14:11 UTC it also named `execFile` at `run-scope/live.ts:22` (from `cpu-limits/apply.ts:32`, up to 1,520 ms) and `retro-figures/samples.ts:54` (1,490 ms).

**Open:** a hold of 1.0 to 1.5 s is shorter than the 8 s, so these lines alone do not explain the late answer. How long the commands that `/api/host` starts take at that second, with several check-in sessions reading files, is still to be measured.

### The bursts on ai-server

`scripts/check-in-burst/burst.ts` sends one `check_in`, eight `ticket` reads and one direct read of `/api/host` in the same second, each over an SSH session of its own, from another machine. It ran on 1 January at 13:49 UTC with `--no-inspector`: a board's inspector lets any process of its host drive it, so it is not opened on a live board.

**Its ticket reads were not made.** The script asked for them with no key, and all 80 were refused (mended since). So each burst was one `check_in` and one `/api/host` read, and it did not cover minute 34. No answer was late by 8 s, and no hold line was written.

| Burst | `/api/host`, ms | `check_in`, ms | Connecting, ms | `/api/host` in the board, ms | Board loop max, ms | Held over 1 s |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 418 | 872 | 1199 | 417 | 141 | none |
| 2 | 288 | 945 | 1190 | 280 | 261 | none |
| 3 | 205 | 904 | 1146 | 280 | 261 | none |
| 4 | 233 | 1061 | 1248 | 218 | 207 | none |
| 5 | 334 | 976 | 1245 | 218 | 207 | none |
| 6 | 188 | 778 | 1238 | 180 | 163 | none |
| 7 | 277 | 835 | 1219 | 180 | 163 | none |
| 8 | 207 | 953 | 1277 | 250 | 234 | none |
| 9 | 261 | 838 | 1206 | 250 | 234 | none |
| 10 | 304 | 1009 | 1412 | 213 | 163 | none |

"Connecting" is the SSH session and the start of the tool. The two board columns are the worst of the minute the burst fell in.

### What was done about them

| What held the thread on `agents` | What became of it |
| --- | --- |
| `execFile`, `host-route.ts` (`systemctl` for each service) | started on the program thread, with the scope calls of `run-scope/live.ts` (`busctl`, `systemctl`), `defaultGit` and the journal read that `check_in` asks for |
| `postMessage`, `board-thread.ts` | **Fewer bytes, cause not shown.** A changed queue was copied whole; only its changed fields are now. The line had 246 ms of processor in 1,216 ms, so how much of the hold was the copy's size is not known. |
| `retro-figures/samples.ts` | each repository's name is searched once, not once for every event that names it |

`/api/host` waits at most 500 ms for a part that runs a program or reads files, and then answers with that part's last reading and its time. A tool that gets no answer in time says how long it waited and how long its own process was held, not that the board thread is busy. The board logs a forwarded read that took over 2 s or whose caller left, and sends `atomaut_loop_hold_over_2s_longest_ms` for each call that held its thread over 2 s.

`request-threads/host-read-burst.e2e.test.ts` makes ten tool calls at once with each program start from the board thread holding it for 1,160 ms. That is a model of the lines above, not a measurement: `/api/host` took 12.9 s before and under 1 s after.

**Still open:** why an answer took over 8 s, when the holds were 1.0 to 1.5 s, was not measured on `agents`.

## Also left

- `after-merge/store.ts` still writes synchronously (named once live, 2,436 ms). Its writes record runs the queue database has just committed; written later, a killed board would queue such a run again.
- Small state files are still read synchronously, as before.
- A program the board starts other than through `realExecAsync` still starts on the board thread.
- A board asked to stop or to restart for an update writes all that waits before it exits, within the 90 s systemd gives it by default: it waits at most 20 s for runs that are starting or closing, then writes (`server/pending-saves.e2e.test.ts`).
- A process killed outright (not asked to stop) loses the state writes still waiting; each file keeps what it held. A write that is acted on (a post, a filed ticket, a reviewer's restart, an answered request) is awaited first, with one exception: the list of cases an unrouted-wait ticket request names is recorded as the request is built, so a killed board may name a case in a later comment again.
- The order holds among the shared writer's writes. A synchronous write (a database commit, a filing ledger) can land before a state write asked earlier.
