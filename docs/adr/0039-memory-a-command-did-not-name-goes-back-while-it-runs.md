# Memory a command did not name goes back while it runs

A command that named no memory kept its whole booking to its end, and on 2026-12-28 one that used 0.4 GB held 9.3 GB while others waited for 1 GB each. The board now lowers such a booking each minute towards the most the command has used, with a margin, and raises it again when the command grows. The command's memory limit stays where it started. This amends ADR 0035, which ruled out lending the memory a live lease has not used: that still holds for memory a command named.

## Considered options

- **Lower the limit with the booking.** The two would agree, but a command that reaches its peak late would be killed on a host with memory free.
- **Only a smaller figure at the start.** Simpler, but any fixed figure is wrong for some unknown command, and the error would last as long as the command.
- **Give back named memory too.** It frees more, but naming it is the one way a caller has to say that its peak comes late.

## Consequences

- Two commands can grow into memory that one of them gave back. The memory floor, the reserve and freezing under pressure then protect the host, as for any command that uses more than it booked.
- A command that peaks late and must have its memory booked has to name it.
- A lease with no scope of its own keeps its booking, since the board cannot see what it uses.

## A booking follows what was used of late (HEY-560)

A booking never went under the most the run had ever used, so a run kept the booking of its lint and typecheck to its end. It now follows the most the scope used in the last 3 minutes, the window in which idle cores are judged, with the margin of before. Until 3 minutes have been watched, which starts anew after a parked wait and after a look that did not see the scope, the highest use counts. An elastic lease keeps its highest use, since its figure is for each job. The scope's limit is still never lowered, and the floor and the reserve for short work are never lent.

What a booking gave back may be needed again, and ai-server ran out of memory on 2026-12-29. So the largest difference between a start booking and the present one, among the running leases of a fixed size, is held out of the free memory: one run can grow back and the host keeps its floor. A lone lowered run therefore gives nothing to others. A run that uses more than its present booking is booked that use and the margin at once, up to its start booking, with room or without, and once a booking has come down the whole reserve is kept while that lease lives, so nothing new is given until the sum fits. A parked lease is booked at its start booking again, so its resume asks the host for all it may grow back to.
