# A booking follows measured use, under a limit that does not move

Runs waited for memory that other leases had booked and did not use: a test run was booked at the worst of its last 20 peaks, and a command that named its memory kept all of it to its end. A test run is now booked at its typical measured peak while its limit stays at the worst, and named memory goes back after 3 minutes have been watched, because the hold for growing back (HEY-560) keeps room for the one lease that could grow the most.

## Considered options

- **Keep booking and limit equal.** Safe and simple, but every check then holds its worst case for its whole life.
- **Lower the limit too.** A run over it is stopped and started again, which costs more than it frees.
- **Lend less of the floor or the reserve.** They are the owner's guard since ai-server ran out of memory on 2026-12-29.

## Consequences

- Two leases can grow into the same memory. The floor, the reserve and freezing under pressure protect the host then, as for any lowered booking.
- A lone booking under its limit frees nothing, since its difference is what is held. The gain starts at the second.
- This amends ADR 0035, on the booking of a test run and on memory a command named, and ADR 0039, on named memory.
