# A lease is booked at its measured peak and capped by what it named

A lease booked the larger of the memory its command named and the memory it was measured to take, so a command that named too much kept memory from work that waited. A command with at least 3 measured peaks is now booked at the worst of them with 20% over, when that is less than it named. Its memory cap still follows what it named. Since HEY-467 a named figure wins over what was measured, also when the command was measured to take more: the cap holds the command to it, so the host is safe from one that named too little.

## Considered options

- **Cap at the booking too.** Booking and limit would agree, but a command that grows once past its history would be killed where it ran before.
- **Lend the memory a live lease has not used.** It frees more, but the memory can be taken back only by killing the holder or by letting the host run short, and many commands reach their peak late.

## Consequences

- A command may use more than its booking, up to its cap. The board sees that use at its next look and gives out less. The memory floor covers the time between.
- The board and the command must both know the two figures. An ask from an older release does not say it does, and is booked as before.
- History is kept by what a command is (its repository, folder and a hash of its words, HEY-467), with its name as the fallback, so a new name for each ticket loses no history. A command whose words change each run has only that of its name.

Amended by ADR 0038 (HEY-525): memory a command did not name does go back while it runs. What is said here still holds for memory a command named.
