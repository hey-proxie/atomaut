# A caller that named no jobs gives cores back, down to a fair share

A command under `budget run` with no `--jobs` is given every free core. On 2027-01-01 one such command held 13 of 16 cores for 56 minutes while two checks that needed 3 each waited over 36. A lease whose caller named no jobs now gives cores back to an ask that has waited 60 seconds: what that ask needs to start, and never below an equal part among those who give and those who wait. An elastic holder learns it at its next ask, and the board resizes any other lease at its look. Its memory stays booked and nothing is stopped.

## Considered options

- **Cap such a run while tickets are at work.** It is decided once, at the start, so cores stand idle when nobody asks, and a ticket that starts later still waits.
- **Give back only at the command's next task.** Only an elastic command asks between tasks, and the one that caused this was not.
- **A larger reserve.** Cores would stand idle all day, and two checks would still collide.

## Consequences

- `--jobs` still keeps the cores it names ([ADR 0041](0041-cores-a-command-did-not-name-go-back-while-it-runs.md)).
- A command keeps the processes it started, so it runs slower on fewer cores. It grows back once the host is calm.
- A command with no scope, as one of `atomaut process start`, has no quota, so the CPU can be oversubscribed while another uses what it gave back (as in [ADR 0049](0049-a-core-nobody-named-and-nothing-uses-is-lent.md)).
- A ticket the board queued itself gets cores from such a lease too, after every other ask.
- An ask that is short of memory gets nothing by this.
- A lease of `budget acquire`, of break check or of a command with scopes of its own keeps its cores: its holder was told what it may start, and nothing holds it to fewer. So does a lease whose command runs break check inside it. Break check tells the board when it starts there, and takes no more cores than the lease then holds, so none is booked twice.
- A `budget acquire` lease, and one whose command names break check, takes no more than half of the host's cores while another ticket is at work. A break check that a script starts is not seen at the start, so its lease is cut to that half when break check tells the board.
- A round on an open pull request that waits for CPU takes nothing from such a lease: it does not wait the 60 seconds the rule asks of a caller.
