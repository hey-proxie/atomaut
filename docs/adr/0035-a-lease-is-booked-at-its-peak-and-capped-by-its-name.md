# A lease is booked at its measured peak and capped by what it named

A lease booked the larger of the memory its command named and the memory it was measured to take, so a command that named too much kept memory from work that waited. A command with at least 3 measured peaks is now booked at the worst of them with 20% over, when that is less than it named. Its memory cap still follows what it named, so no command is stopped at a peak it was allowed before.

## Considered options

- **Cap at the booking too.** Booking and limit would agree, but a command that grows once past its history would be killed where it ran before.
- **Lend the memory a live lease has not used.** It frees more, but the memory can be taken back only by killing the holder or by letting the host run short, and many commands reach their peak late.

## Consequences

- A command may use more than its booking, up to its cap. The board sees that use at its next look and gives out less. The memory floor covers the time between.
- The board and the command must both know the two figures. An ask from an older release does not say it does, and is booked as before.
- A command with a new name for each ticket has no history, and is booked at what it names.
