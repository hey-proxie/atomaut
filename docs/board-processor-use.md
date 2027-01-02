# The board's processor use

What the board's own process and service use, and how to read it (HEY-677).

## Why this is measured

On `agents` on 1 January 2027, 14:12 to 14:16Z, with 10 tickets running, the board's service used 2.3 cores over 15 s. Over 30 s the board's own process used about 1 core (main thread 0.63, V8's helper threads about 0.4) and 497 programs were started. These are the ticket's readings.

## What is known about the causes

These were found while the work was planned, before the figures below existed. Cause 1 is how the read was then: see "The read of moved paths now".

1. **The read of moved paths asks git once for each claimed path.** 209 `git ls-tree` and 53 `git log` were seen in 30 s (measured); that most of the `git log` come from this read is likely. `src/ticket-mode/moved-paths/` asks again for every path whenever the default branch moves.
2. **Each `gh` call goes through a shell wrapper that starts many helpers.** One `gh api` read answered 304 starts 50 programs, `gh` included (measured with stand-ins on a developer machine). The 33 reads seen in 30 s would then be about 1,650 programs (an estimate, not a reading of `agents`).
3. **Starting a program from a large process costs the main thread time, and V8's helper threads use their own.** The hold lines of `agents` name `execFile` most often (measured). What the helper threads do is not known; garbage collection is likely.

The three largest causes are named from the live figures below before any of them is mended.

## The three largest causes, from the live figures

Read on `agents` on 1 January 2027, with the figures of step 1 and before anything was mended. The board had sent them since about 18:42Z, with 3 to 10 runs. The counts are the 10 minutes to 19:09Z.

| Programs the board's process started in those 10 minutes | Count | Share |
|---|---|---|
| all | 6,890 | |
| `git ls-tree` | 3,176 | 46% |
| `herdr` | 1,102 | 16% |
| `git log` | 891 | 13% |
| `gh` | 645 | 9% |
| `busctl` | 559 | 8% |

The service used 1.19 cores (1.09 to 1.50 over the readings). Of that the board's own threads were: main 0.40, libuv 0.07, worker 0.08, V8's helpers 0.07, profiler 0.007. The rest, about 0.57, is what it starts.

**The main thread** (the profile's line at 19:01Z): busy 40.6% of 11 minutes, garbage collection 1.3%. Most in `execFile` under `worktree-ready/worktree.ts` (every `git`) 8.3%, no JavaScript frame 3.4%, `lstat` in `memory-folder/limits.ts` 2.4%, `canonicalPull` in `board-view/pull-url.ts` 1.8% (measured).

**The helper threads:** the main thread's collections took about 0.009 of a core against the 0.07 of V8's helpers. The profile does not say what the helpers do, and collection is still only likely for part of it (not measured).

So the three largest causes are:

1. **The read of moved paths.** `git ls-tree` and `git log` were 59% of the counted starts, and starting `git` is the main thread's largest call.
2. **The `gh` wrapper's helpers.** At 50 programs a read (cause 2 above), 645 calls are about 32,000 programs, more than everything counted here. This is an estimate: the count cannot see them.
3. **Asking `herdr` about panes.** 16% of the counted starts.

`busctl`, 8% of the counted starts, was not among the causes known before. See "What still stands in the way".

## The read of moved paths now

For each repository the board asks git once for each commit of the default branch (`src/ticket-mode/moved-paths/history.ts`), however many paths are claimed:

- one `git ls-tree`, of the claimed paths and the folders above them, says which are there;
- one `git log` finds the last removals of those that are not;
- when the branch moves forward, only the commits it moved by are searched. After a rewrite, or when a claim needs a search anyway, the whole line is.

At the same commit only a claim not asked before starts a program, beside the `git rev-parse` calls that find the commit. A path that did move adds its pull request's file list, and what following its new name takes. One read of a repository runs at a time, and one that passes its limit still keeps its answer. A read that has not ended after 30 limits is given up on, and the next one starts. A search that lists more than git's output is taken is made one path at a time.

The listing is not of the whole tree: `atomaut`'s is 847 KB, close to the 1 MB of output the board's `git` takes.

## The before reading

The 50 minutes to 19:33Z on 1 January 2027 on `agents`, which is all the figures held then, with 4 to 10 runs. Steps 2 and 3 are measured against it.

| | Before |
|---|---|
| Processor use of the service | 1.12 cores on average, 1.50 over the highest 10 minutes |
| Main thread, V8's helpers | 0.36 and 0.07 cores |
| Programs the board's process started | 25,603, about 512 a minute |
| `git ls-tree` | 11,158 |
| `herdr` | 3,721 |
| `gh` | 3,538 |
| `git log` | 3,052 |
| `busctl` | 1,928 |
| `git rev-parse` | 652 |

## The `gh` wrapper now

A plain `gh api` read answered 304 starts 15 programs, `gh` itself included, and 16 on the one call in sixteen that also trims the cache. The wrapper of `main` started 52 for the same read (both counted by `src/packaging/gh-wrapper/gh-wrapper-programs.e2e.test.ts`, which holds it to 16; the wrapper's own shell is the command the caller started and is not counted). A read made as a role's GitHub App starts one `date` more, for the token's age.

The aim was 11. These are left, and why the shell cannot do their work:

| Programs | Why each is needed |
|---|---|
| `gh-real` | The call. |
| `sha1sum` twice | The cache entry's name, and the digest of the arguments the ledger line carries. |
| `date` twice | The age of the entry before the call, and the time of the ledger line and the stored entry after it. |
| `mktemp`, `rm` | One private folder for the response, made and removed. |
| `wc` twice | Whether the kept `ETag` has a body under it (HEY-669), and whether the ledger is over its limit. |
| `flock` twice | The installation's slot and its start (pacing). |
| `sed` | The calling command line in the ledger, which holds NUL bytes that `sh` cannot read. |
| `tail` twice, `mv` | Replaying the kept body to the caller and into the entry, and putting the entry in place in one step. |

One difference in how it writes: `starts`, the pacing record, is written in place and no longer through `starts.new` and `mv`. Every reader and writer of it holds `starts.lock`.

## Panes are asked once

`herdr pane process-info` is asked once for a pane's shell and once for its Claude process (`src/ticket-mode/run-environment/pane-process.ts`). The pid is kept with the process's start, and used while `/proc/<pid>/stat` shows that start; a Claude process must also still be named `claude` and be in the foreground of its terminal. "No Claude process" is never kept. The environment and the start time are read from `/proc` each time. herdr never gives a closed pane's id to another pane.

The shell's pid is asked for by the sweep that runs each minute, which asked it up to three times a minute for each pane.

## With steps 1 and 2 live

Read on `agents` for the 10 minutes to 20:42Z on 1 January 2027, on a release with step 2 (installed 20:20Z), with 4 to 8 runs working and up to 3 reviews.

| | Before | With steps 1 and 2 | The ticket's bound |
|---|---|---|---|
| Processor use of the service | 1.12 cores | 1.16 cores | under 0.5 |
| Main thread, libuv, worker, V8's helpers | 0.36 and 0.07 (main, helpers) | 0.38, 0.20, 0.08, 0.08 | |
| Programs the board's process started, a minute | 512 | 257 | 102 (a fifth) |
| `git ls-tree` and `git log`, a minute | 284 | 12 | |
| `herdr`, a minute | 74 | 93 | |
| `busctl`, a minute | 39 | 54 | |
| `gh`, a minute | 71 | 46 | |

The two readings were taken under different loads, so only a change as large as the one in `git` says anything.

## What still stands in the way

- **0.5 of a core cannot be reached by starting fewer programs.** The board's own threads used 0.74 of a core in the reading above. The main thread alone used 0.38: its largest calls are starting `git` (HEY-660 moves that off the thread), the walk of the memory folders (`src/ticket-mode/memory-folder/limits.ts`) and the board's view. What libuv's 0.20 does is not known.
- **A fifth as many counted programs is not reached by what has been measured.** `herdr`, `busctl` and `gh` alone were 193 a minute against a bound of 102. How much of `herdr` was `pane process-info` is not known, because the count names the program only.
- **With the helpers of the `gh` wrapper counted it is close, by estimate and not by reading:** about 4,100 programs a minute before (512, and 71 `gh` calls of 50 each) against about 950 with all three steps (257, and 46 `gh` calls of 15 each), which is 23%.
- `busctl` writes CPU limits that have changed, and repeats no question.

The reading with all three steps live is taken after the release.

## The figures

Sent once a minute with the board's other figures, each a counter with a `host` label. A restart shows as a reset.

| Figure | Labels | What it counts |
|---|---|---|
| `atomaut_board_cpu_seconds_total` | | The processor time of the board's service (its cgroup): the board and what it starts there. A run or a command moved to a scope of its own is not in it. |
| `atomaut_board_thread_cpu_seconds_total` | `thread`: `main`, `v8`, `libuv`, `worker`, `profiler`, `other` | The processor time of the board's own threads. |
| `atomaut_board_gc_seconds_total` | `kind`: `minor`, `major`, `incremental`, `weakcb`, `other` | The time of the main thread's garbage collections. |
| `atomaut_board_programs_total` | `program`: the file's name, and for `git` its subcommand | Programs the board's process started. At most 30 names, the rest as `other`. |

What they leave out:

- The program count has no programs started by the board's other threads (the program thread's are counted, where they are asked for), none started synchronously, and none that a started script starts itself, such as the helpers of the `gh` wrapper. The service's processor time includes all of these.
- A thread's time is read every 5 s. What it used after the last read before it ended, and a thread that lived between two reads, are not counted.
- A figure that cannot be read is not sent: on Grafana it is a gap, not 0.

On Grafana they are on "What holds us back", in each host's row, under "Processor use and job slots".

## The profile's line

The board logs one `info` line for about every ten minutes of CPU profile:

```
ticket:serve: the board thread was busy 40.0% of 10 minutes, garbage collection 5.0%, most in: execFile at src/...:18 12.0%; ... level=info
```

It is about the main thread only. Each sample counts as an equal share of the profile, so a call during which the thread could not be sampled (blocked in the kernel) counts for less here than in the `the board thread was held` lines. To read the lines:

```sh
atomaut monitoring logs --host=agents --match='board thread was busy' --since=1h
```

**The helper threads are not in that profile.** Set `sum by (kind) (rate(atomaut_board_gc_seconds_total{host="agents"}[10m]))` beside `rate(atomaut_board_thread_cpu_seconds_total{host="agents",thread="v8"}[10m])`. If the two rise and fall together the helpers are collecting, and what is left over is compiling. This is likely, not measured.

## Reading the figures

```sh
atomaut monitoring figures --query='topk(10, sum by (program) (increase(atomaut_board_programs_total{host="agents"}[10m])))' --since=1h
atomaut monitoring figures --query='sum by (thread) (rate(atomaut_board_thread_cpu_seconds_total{host="agents"}[10m]))' --since=1h
atomaut monitoring figures --query='rate(atomaut_board_cpu_seconds_total{host="agents"}[10m])' --since=1h
```

## The search for runs that wait for the same files (HEY-716)

On `agents` the board thread was held over 1 s 29 times in the hour to 00:33Z on 2 January 2027, and `ai-server` not once. The stacks named `pullsOf`, `overlap-hold.ts`, `holding-runs.ts` and `other-ticket-folder.ts`.

**The cause** is queued runs × all entries × readers in one turn of the pass. The search walked every entry for each queued run, finished ones included, and each reader (the starts, the waits, the reservations, the records of each wait) searched again.

**The mend** keeps each answer with the object it depends on (`board-view/file-holds/overlap-hold/remembered.ts`). The queue and its entries are never changed in place, so nothing is cleared: a claim is worked out once for each entry, the holders once for each list of entries, and a run's overlaps once for each list and run. The search walks the runs that hold, not every entry.

**Counts** of one turn, by `scripts/overlap-counts/counts.ts`, on the generated board of `src/ticket-mode/overlap-counts/` (600 finished, 27 queued, 8 running), with free places. The times are of one run on a developer machine and are noisy; the counts are exact.

| | Before | After |
|---|---|---|
| `pullsOf` | 289,604 | 3,283 |
| Whether a run holds, worked out | 220,700 | 638 |
| A run's claim as a holder, worked out | 6,930 | 41 |
| `otherTicketFolder` | 3,048 | 69 |

**Counts on `agents`**, by the same tool on a copy of its board at 03:50Z on 2 January 2027 (998 entries: 968 finished, 23 queued, 7 running; 13,124 planned paths, 11,317 pull request files), `main` at 68043f9898 against the change, with the same answers from both. One turn, as the queue read / with free places / with every run reserving:

| | Before | After |
|---|---|---|
| Time, ms | 988 / 1,050 / 1,058 | 96 / 75 / 89 |
| `pullsOf` | 176,271 / 208,925 / 209,217 | 2,538 / 4,176 / 4,176 |
| Whether a run holds, worked out | 143,568 / 169,548 / 169,548 | 998 / 1,003 / 1,003 |
| A run's claim as a holder, worked out | 774 / 943 / 943 | 11 / 16 / 16 |
| `otherTicketFolder` | 16,822 / 20,433 / 23,652 | 383 / 459 / 459 |

The generated board has far fewer planned paths than `agents`, so it shows the shape of the work, not its time.

To read a host's own board, which writes nothing to it:

```sh
node scripts/overlap-counts/counts.ts --old <a checkout without the change> --new <a checkout with it>
```
