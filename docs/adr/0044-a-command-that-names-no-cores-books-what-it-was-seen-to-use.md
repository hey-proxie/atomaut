# A command that names no cores books what it was seen to use

A command under `budget run` with no `--jobs` booked every free core at each start, and gave idle ones back only after 3 minutes (ADR 0041). The board now learns the most cores a command used over 5 seconds, in the store that holds its learnt memory, and books the highest of its last 5 runs plus one core. It still tells the command the number of workers it would have had, and books the memory of all of them. The scope's quota holds the command to its cores, and the lease grows when the command is busy.

## Considered options

- **Tell the command the lower number too.** Its pool would then be as small as its booking, so a run could never show that it needs more.
- **Shorten the 3 minutes of ADR 0041.** Its replay showed that a shorter window takes cores that runs need again, and each start would still book everything.
- **Learn in a store of its own.** Two stores with their own keys and limits can disagree about the same run.

## Consequences

- ADR 0041 rejected fewer cores at the start, because a suite sizes its pool once. The pool now keeps its size, so that reason no longer holds.
- A run that used over 80% of what its quota allowed says nothing of its need, so the next one books twice as much. A run that its quota stopped below that is not counted.
- A command that steadily needs more than about 4 cores can use over 80% of what it books, so on a full host some of its runs book twice as much as they need.
- A lease that was parked comes back with what it had booked, not with all that is free (ADR 0043).
- While fewer than 3 runs are known, a command books every free core, as before. As for memory, a command with no run of its own goes by the runs of its name, so its first run may book less.
- After a restart of the board, a command that had grown holds its booked cores again until it is seen to be busy.
- A command with a much larger job than its last 5 runs starts on too few cores when the host is full, until its lease grows. `--jobs` prevents this.
