# A run gives its cores back while it waits for a suite slot

[ADR 0043](0043-a-suite-starts-when-the-jobserver-leases-it-its-least-cores.md) replaces the wait for a slot: a suite now waits on its lease, and a slot only records a suite that runs. That a run which waits holds no cores still stands.

[ADR 0042](0042-cores-first-then-the-suite-slot.md) replaces the order below, and the 5 minute limit: a run now books its cores before it takes the slot. The parking of a lease stands.

A check is started inside `atomaut budget run`, so it had its cores booked before it asked for one of the two suite slots, and on 2026-12-27 checks that only waited kept the host's cores from everybody else. A run that waits for a slot now has its lease parked: the board books nothing for it until it has the slot, and then books exactly what it had. The order is slot first, cores second, everywhere, so no run holds cores while it waits for a slot.

## Considered options

- **Take the slot before the booking.** Simpler, but the booking is made outside the check by a command that cannot know a slot will be wanted.
- **Let the jobserver give out the slots too.** One queue for both. But a slot is a kernel lock so that it works while the board is away and ends with its holder.
- **Only end idle holders sooner.** The wait would be shorter, and the cores would still be booked during it.

## Consequences

- A run can hold a slot while it waits for cores. It goes to the front of the queue, and after 5 minutes it goes on without admission, so the leases can then add up to more than the cores until some end.
- A command that does other work beside the check that waits is not counted for that work while its lease is parked.
- A lease of `budget acquire` is not parked, since nothing links it to the process that waits.
- While the board is away, or is of an earlier release, a wait keeps its cores as before.
