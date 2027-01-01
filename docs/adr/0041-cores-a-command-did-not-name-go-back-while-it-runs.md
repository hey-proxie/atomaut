# Cores a command did not name go back while it runs

A command under `budget run` with no `--jobs` booked every free core until it ended, and the command line does not show how many it needs: a script hides what it runs. On 2026-12-28 a script of eight `python3 -m unittest` commands held 12 cores for 19 minutes and used 0.53 on average. The same day a script around one `python3 -m unittest discover` held 12 for 19 minutes with about 1 in use, while the run's own next suite waited. The board now goes by what the lease's scope uses. After each 3 minutes it keeps the most the scope used, plus 1 core or half of that use, whichever is more (up to a quarter of a core over a whole number is not rounded up), and gives back the rest. A command that gets busy again grows by the path of wide leases (ADR 0040), up to what it started with. A command that named its cores keeps them.

## Considered options

- **Read scripts as well as command lines.** Each kind of script, Makefile or program would be one more special case, and one that is not read still holds the host.
- **Give such a command fewer cores at the start.** A test suite sizes its pool once, so it would stay small for its whole run on a free host. ADR 0044 does this now, and keeps the pool's size, so that reason no longer applies.
- **A shorter window.** Replayed over 31 recorded runs that used 2 cores or more, a window of 80 s took cores that 15 of them needed again, 120 s did so to 8, 160 s to 4 and 200 s to 2.
- **A longer window.** At 5 minutes and more, a full host with idle processors lasts longer than the 5 minutes the ticket allows.
- **Take cores from commands that named `--jobs` too.** They stated a need, so `atomaut budget` only says that they are mostly idle.

## Consequences

- What a lease uses is what its own scope and its process tree use (ADR 0045), so a command that works in a scope it made itself is not idle. While the tree's CPU time cannot be told, because a cgroup of it elsewhere is shared or has no figure, nothing goes back and the 3 minutes begin again.
- A command that is quiet for over 3 minutes and then starts many workers has them on few cores until it grows. A lease grows only on a host that has been calm for 60 seconds. `--jobs` prevents this.
- `$ATOMAUT_BUDGET_JOBS` stays what it was at the start, so it can be more than the lease holds.
- No more goes back at a look than the processors that stand idle, so work outside the scope, in a container say, is not booked twice. On a host whose processors are all in use, nothing goes back.
- A lease whose command makes scopes of its own, as break-check does, has all it gave back booked to it again, and is not watched after that.
- It grows by the rules of a wide lease, so a queued ticket's command stays small while a person's ask waits.
- Memory does not follow the cores. ADR 0039 has its own rule.
- After a restart of the board, a command has its first number of cores again until a window has passed.

A lease whose caller named no jobs also gives busy cores back to an ask that has waited a minute ([ADR 0051](0051-a-caller-that-named-no-jobs-gives-back-to-a-fair-share.md)).
