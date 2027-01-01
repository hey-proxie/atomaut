# The board's processor use

What the board's own process and service use, and how to read it (HEY-677).

## Why this is measured

On `agents` on 1 January 2027, 14:12 to 14:16Z, with 10 tickets running, the board's service used 2.3 cores over 15 s. Over 30 s the board's own process used about 1 core (main thread 0.63, V8's helper threads about 0.4) and 497 programs were started. These are the ticket's readings.

## What is known about the causes

These were found while the work was planned, before the figures below existed.

1. **The read of moved paths asks git once for each claimed path.** 209 `git ls-tree` and 53 `git log` were seen in 30 s (measured); that most of the `git log` come from this read is likely. `src/ticket-mode/moved-paths/` asks again for every path whenever the default branch moves.
2. **Each `gh` call goes through a shell wrapper that starts many helpers.** One `gh api` read answered 304 starts 50 programs, `gh` included (measured with stand-ins on a developer machine). The 33 reads seen in 30 s would then be about 1,650 programs (an estimate, not a reading of `agents`).
3. **Starting a program from a large process costs the main thread time, and V8's helper threads use their own.** The hold lines of `agents` name `execFile` most often (measured). What the helper threads do is not known; garbage collection is likely.

The three largest causes are named from the live figures below before any of them is mended.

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
