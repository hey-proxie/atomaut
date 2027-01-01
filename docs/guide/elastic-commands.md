# Elastic commands

`atomaut budget run` fixes a command's jobs when it grants the lease. A command that starts on a busy host then stays small after the host is calm. A command that works through many independent items can instead ask, between items, how many it may have under way now.

```
atomaut budget run --elastic --name=replay --jobs=14 --memory=10G -- <command>
# inside the command, each time an item ends:
atomaut budget share --running=2 --jobs=40      # stdout: 9
```

Use `--elastic` when the work is many items that can start at any time. A command that does not use it keeps the lease it was given, unless it starts wide.

A test runner settles its worker count once, as it starts, so it cannot ask between items. `budget run` starts it wide: with all its workers, held to the free cores by its scope's CPU quota, and the board moves the lease ([how commands are held](services.md)). It does so on its own for the test commands it recognises; pass `--wide` for a suite that a script or a shell starts. `--wide` cannot be used with `--elastic`, `--single` or `budget acquire`.

## The rules

- `--jobs` on `run` is the most the command can ever use, and `--memory` is the memory for that many jobs. Both are optional. The command starts with what is free now (`$ATOMAUT_BUDGET_JOBS`) and does not wait for all of `--jobs`.
- `--min-jobs=<n>` on `run`, optional, is the fewest jobs the command will do with. It starts only once that many cores and their memory are free, and it opts the lease into giving cores back below what it started with (see [giving cores back](#giving-cores-back)). Under `--jobs` it also says what the command needs: a lease that is not `--elastic` is counted at its `--min-jobs` from its start, and what the command does not use above that is lent (HEY-634, [services](services.md)).
- `--running=<n>` is the number of items still under way, not counting the one that just ended. 0 is allowed.
- `--jobs=<n>` on `share`, optional, is the most the command can use from now on, such as the items left. Name it: the memory one job takes is learnt as the peak over the most jobs the lease held, so a command told more than it has items for looks lighter than it is.
- Stdout is one whole number of at least 1, and the reason goes to stderr. Start items while fewer than that number are under way, and never stop an item to get down to it.
- The number grows only after the host has been calm for 60 seconds, never on a busy host, and only as far as the free memory holds. It shrinks at once. Under pressure it is 1. Elastic commands share evenly.
- What a lease holds above what it started with is lent: a new run may start on those cores, and an ask that waits for CPU, or for the memory those jobs hold, is owed them. You give them back at your next ask. A run that has not started is not counted on the memory: that is never lent.
- When the board does not answer, the number is the one the command started with.
- A lease whose `--jobs` nobody typed, and that uses less than it holds for 60 seconds (or, where it stated its least, from its start), has the rest lent to any next ask ([services](services.md)). `budget share` then answers the booked cores and the lent ones nobody else took, so no new item starts on a core that was given away.
- A command that grows well past its lease is stopped with exit code 137, and stderr says why. Every `budget run` that ends with 137 gets a line: the reason, or else what could not be read (HEY-483). The cap is on what the command named (or its measured figure for a job when that is more), also when the lease is booked under it (HEY-446), and the headroom is half of that, at least 2 GB and at most 4 GB.
- The memory cap rises with the number `budget share` prints, before it prints it. It never falls. When it cannot rise, the number is the one the command started with.
- For a command that named no `--memory`, the figure booked for each job falls towards what the command uses (HEY-525); what each job is allowed, and so the cap, does not.
- While cores are kept for an ask that has waited long ([who waits](services.md)), no lease grows: `cores are kept for an ask that waits: no growth`. What a lease holds above its start is still given back to those who wait.
- Ask at most once every 5 seconds: the board looks at the host that often.
- The CPU limit follows the lease within one look. An elastic command starts with no limit of its own, so a pool sized at its start can still grow, and the board holds its scope from its next look to the lease's jobs and its part of the free cores ([how commands are held](services.md)).

`atomaut budget` and the `budget` tool name a lease that is at least 10 minutes old and could hold at least twice its jobs, and at least 2 more. For an elastic lease, "could hold" is no more than its next ask would be given: a core kept for or owed to an ask that waits is not counted.

`atomaut break-check` takes its own lease this way, with `--min-jobs=1`, and asks before each copy (HEY-508) and, while they run, every 5 seconds. Copies that only wait make room for more, and the lease gives back the cores they cannot use (HEY-533, [development](development.md)). Between two runs of its tests it also gives way to a test run that waits to start, or to an ask that has waited 90 seconds: it asks its lease down to 1 core, parks it, and has it booked again as it takes its suite slot afterwards (HEY-575, [development](development.md)).

## Giving cores back

A lease whose caller named neither `--jobs` nor `--min-jobs`, elastic or not, also gives cores back to an ask that has waited 60 seconds: what it needs to start, never under an equal part among the leases that give and the asks that wait, and nothing to a round or to an ask short of memory (HEY-655, [services](services.md)). Name `--jobs` to keep what you ask for. A lease of `budget acquire`, and one whose command runs `break-check` inside it, gives none back.

An elastic lease that named `--min-jobs` gives cores back to what waits for them (HEY-526):

- A round on an open pull request that waits for CPU calls at once. Any other ask calls once it has waited 60 seconds. Rounds come first.
- The lease gives what the callers need beyond what is free after the cores kept for short work, down to its `--min-jobs`. When several wait, it keeps at least an equal part among the callers and the leases that give. A caller it could not satisfy is passed over.
- Nothing is stopped. The next `budget share` prints the smaller number, and the cores come back as the items under way end. The number does not grow again while the caller still waits.
- `--min-jobs` bounds only what waiting work takes: when short work or runs use the cores kept for them, a lease still shrinks to 1.
- `atomaut budget` says it: `break-check (A11-1076) gives back 3 cores after its running copies: A11-1046 waits`, and `--json` has it as `givingBack`.

A `budget run` around `atomaut break-check` that names `--min-jobs` is made elastic, so that it can give back too; without `--min-jobs` its lease stays fixed.

## A thread pool in Python

```python
import os, subprocess, time
from concurrent.futures import ThreadPoolExecutor, FIRST_COMPLETED, wait

def run_all(tasks, work):
    share = int(os.environ.get("ATOMAUT_BUDGET_JOBS", "1"))
    asked = 0.0
    waiting, under_way = list(tasks), set()
    with ThreadPoolExecutor(max_workers=os.cpu_count()) as pool:
        while waiting or under_way:
            while waiting and len(under_way) < share:
                under_way.add(pool.submit(work, waiting.pop(0)))
            done, under_way = wait(under_way, return_when=FIRST_COMPLETED)
            for each in done:
                each.result()
            if time.monotonic() - asked >= 5:
                asked = time.monotonic()
                share = present_share(len(under_way), len(under_way) + len(waiting), share)

def present_share(running, most, last):
    command = ["atomaut", "budget", "share", f"--running={running}", f"--jobs={max(1, most)}"]
    try:
        return int(subprocess.run(command, capture_output=True, text=True, check=True, timeout=30).stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return last
```

## A shell loop

This needs nothing but `sleep`. Run it as `atomaut budget run --elastic --name=sleeps --jobs=8 -- bash loop.sh` to watch the number follow the host.

```bash
share=$ATOMAUT_BUDGET_JOBS
for item in $(seq 1 120); do
  while [ "$(jobs -r | wc -l)" -ge "$share" ]; do
    wait -n
    share=$(atomaut budget share --running="$(jobs -r | wc -l)")
    echo "$(date +%T) share=$share"
  done
  sleep 30 &
done
wait
```
