# A lease is booked at its measured peak and capped by what it named

A lease booked the larger of the memory its command named and the memory it was measured to take, so a command that named too much kept memory from work that waited. A command with at least 3 measured peaks is now booked at the worst of them with 20% over, when that is less than it named. Its memory cap still follows what it named. Since HEY-467 a named figure wins over what was measured, also when the command was measured to take more: the cap holds the command to it, so the host is safe from one that named too little.

## Considered options

- **Cap at the booking too.** Booking and limit would agree, but a command that grows once past its history would be killed where it ran before.
- **Lend the memory a live lease has not used.** It frees more, but the memory can be taken back only by killing the holder or by letting the host run short, and many commands reach their peak late.

## Consequences

- A command may use more than its booking, up to its cap. The board sees that use at its next look and gives out less. The memory floor covers the time between.
- The board and the command must both know the two figures. An ask from an older release does not say it does, and is booked as before.
- History is kept by what a command is (its repository, folder and a hash of its words, HEY-467), with its name as the fallback, so a new name for each ticket loses no history. A command whose words change each run has only that of its name.

Amended by ADR 0039 (HEY-525): memory a command did not name does go back while it runs. What is said here still holds for memory a command named, but for what HEY-658 changed, at the end.

## A test run is booked at a base and so much a worker (HEY-560)

`check:changed` holds its peak in lint and typecheck, so booking each worker at what one job of it took booked the whole command once a worker: 8 workers of a command that peaked at 3.5 GB asked for 33 GB. A test run (a `wide` ask) that names no memory, with a history that says how many jobs made it, is now booked for `n` workers at the largest, over every kept peak, of the peak with 20% over and 0.25 GB for each worker it had fewer than `n`, never under 2 GB. 0.25 GB is HEY-552's figure for a worker. A peak made with more workers counts as it is: a booking is lowered only by what runs of that size were measured to use.

Once at least 3 kept peaks of 1 GB or more were made with `n` workers or more, nothing is added for workers: the booking is the largest kept peak with 20% over, never under 2 GB (HEY-615). Adding 0.25 GB for each worker an older, smaller run lacked booked 13 workers at 6.8 GB where the largest run of that size took 4.6 GB. Smaller runs' peaks still count, since lint and typecheck make the peak whatever the workers. Peaks under 1 GB do not count toward the 3: they are of runs that ended at once.

Its limit is this figure, and what it books is said at the end (HEY-658): the scope's `MemoryMax` has no headroom over it, so a wrong figure costs that run and never memory that nothing booked. A run stopped there is given 20% more the next time.

## `check:changed` is never limited to under 5.5 GiB (HEY-618, HEY-633, HEY-659)

A booking learnt from a history supposes that the command takes about what it took before. `check:changed` does not: its peak follows the change, so a history of small checks, or of runs that died while planning, books a broad one too little. It was stopped at 2.0, 2.4, 2.9 and 3.5 GB, which is the 2 GB floor and three rises of 20%. 

It runs its lint, then its typecheck, and starts the typed lint and the tests only after both (HEY-633). HEY-618 ran lint and typecheck side by side and set 5 GiB from a lint of 63 files at 0.53 GB; a broad change's lint takes 2 to 3 GB, and on 31 December 2026 checks were stopped at 5 and 6 GB with two Node processes of 2.2 to 3.2 GB each, while their large bookings held other runs waiting for memory (HEY-615's after-merge check). Alone that day, a whole-program typecheck with no incremental state peaked at 3.3 GiB and a whole-tree ESLint with no cache at 2.5 GiB. A run with a cold cache takes longer by the shorter of the two.

The test stage sets the least (HEY-659). HEY-633 set 4.5 GiB from the typecheck and the lint and did not measure the tests. On 1 January 2027 the kernel stopped two checks at 4.5 GiB while their tests ran, after lint and typecheck had ended: rstest's own process held 2.3 to 2.4 GiB and the test processes under it 1.8 to 2.0 GiB together. Of 20 checks of 5 minutes or more seen since that release, 6 peaked over 4.5 GiB (file cache counted) and none over 5.5 GiB; the journal read was cut in some hours, so this is a sample. The number of test workers stays: a wide run starts up to 4 whatever its memory holds (HEY-552). A check that passes 5.5 GiB is still stopped once and then given 20% more.

Its `budget run` therefore names `leastBytes`, 5.5 GiB, in its ask: a test run the board sizes is limited to no less, with a history or without one, and booked no less where it has none. A larger measured peak still limits it higher. The client names it because the board sees only a hash of the command's words. `LEAST_BYTES` stays 2 GB for every other test run, and a board that does not know `leastBytes` ignores it.

## A command with no scope is booked at all it is allowed (HEY-610)

A booking is lowered only for a command with a scope of its own. One with none, as every command in a reviewer's sandbox is, may take all it is allowed and no lower figure holds it, so that is what is booked. On 30 December 2026 a `lint` booked at a peak measured elsewhere, 1.9 GB, held 2.5 GB with nothing to stop it.

## A test run is booked its typical peak, and named memory goes back (HEY-658)

Runs waited for memory that other leases had booked and did not use: on 1 January 2027 checks were booked at 5.4 and 6.1 GB while their median peaks were 3.2 and 2.6 GB. A test run that names no memory is now booked at the median, over its kept peaks of 1 GB or more, of the same figure per peak that its limit takes the largest of, never under 2 GB nor over the limit; with fewer than 3 such peaks it is booked its limit. The limit does not move, and the 5.5 GiB least of `check:changed` bounds the limit only. The difference is held to grow back from the start, by ADR 0039's rule for a booking that came down, so a lone run frees nothing and the gain starts at the second. Only a command with a scope of its own, and not a detached one, is booked under its limit. See [ADR 0052](0052-a-booking-follows-measured-use.md).

Memory a command named is no longer kept to its end: see ADR 0039.
