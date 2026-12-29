# Cores are kept for the oldest waiter, and a wide ask may start on half

The jobserver served any waiting ask that fitted, so a wide one could wait for ever behind smaller ones that came later. An ask that has waited 3 minutes may now start on half the jobs it named, and if even that does not fit, the cores that come free are kept for it. A command that needs all its jobs says so with `--min-jobs`.

## Considered options

- **Strict order of asking.** Simple and fair, but every one-job test run would wait behind a wide reading.
- **Only the flag.** Commands already written name no flag, and those are the ones that waited.
- **Only the reservation.** A command that could work well on 4 cores would leave them idle while it waits for 6.

## Consequences

- Cores can stand idle while they are kept. At most 2 asks of one job use them meanwhile.
- Cores are kept only when the leases that end can satisfy the ask, and never for an ask that is short of memory (HEY-552; before, for 10 minutes at most), so one ask cannot stop the host. A lease whose holder is itself waiting for another is not counted as ending: what it waits for may be what keeps it from ending.
- A command that ignores `$ATOMAUT_BUDGET_JOBS` may now run more jobs than it was given on a host short of cores, as it already could on one short of memory. Since HEY-477 it is held to them by a CPU quota ([ADR 0036](0036-a-scope-is-held-to-its-cores-by-a-quota.md)).
