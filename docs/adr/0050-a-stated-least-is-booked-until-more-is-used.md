# A lease with a stated least is booked that until it is seen to use more

A lent core ([ADR 0049](0049-a-core-nobody-named-and-nothing-uses-is-lent.md)) still counted as booked for a lease's first 60 seconds, and a caller's `--jobs` was kept whole even beside a smaller `--min-jobs`. A lease that states its least (a suite atomaut leases itself, break-check, or a caller's `--min-jobs`) is now booked that from its start and lends the rest, and takes it back when busy. A `--jobs` with no `--min-jobs` is still kept ([ADR 0041](0041-cores-a-command-did-not-name-go-back-while-it-runs.md)), and a lease still unmeasured after 60 seconds is booked whole.

## Considered options

- **Book from the start what the command was seen to use ([ADR 0044](0044-a-command-that-names-no-cores-books-what-it-was-seen-to-use.md)).** It needs history, and does nothing for a command that named `--min-jobs` and has none.
- **A shorter watch than 60 seconds.** The figures are read once a minute and a suite's median run is that long, so most of the first minute would still count.
- **Lend under any named `--jobs`.** The caller stated a need and nothing says part of it is spare.

## Consequences

- An ask made just after a suite starts can take cores the suite is about to use. The suite gets back only what is free, so it can run slower than before.
- `--min-jobs` now also means what may be left to a command once it has started.
