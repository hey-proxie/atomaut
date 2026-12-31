# A core nobody named and nothing uses is lent, not booked

A lease booked cores it did not use whenever no rule watched it: the suite lease that names half the host itself, break-check's lease, and a lease taken outside a run. A core that no caller named and that its lease has not used for 60 seconds now counts as lent: it is left out of the booked figure, any next ask is given it, and the lender takes it back at once when it is busy. A caller's own `--jobs` is still kept ([ADR 0041](0041-cores-a-command-did-not-name-go-back-while-it-runs.md)).

## Considered options

- **Book a suite from what it was seen to use ([ADR 0044](0044-a-command-that-names-no-cores-books-what-it-was-seen-to-use.md)).** Its busiest 5 seconds are far above its usual use, so it would still book about twice what it uses.
- **Shorten the give-back window of ADR 0041.** It cuts cores from a run whether or not anyone wants them.
- **Only stop counting the lent cores.** The figure would look better while a new ask still could not have them.

## Consequences

- A suite on a busy host can lose lent cores to a new ask sooner than before.
- A lease outside a run has no quota, so when it gets busy again the CPU can be oversubscribed until it is booked back.
- "Booked" now means held from others, not the most a lease may use.
- A lender may use its free loan without asking: its quota holds the booked cores and the lent ones nobody else is booked. Nothing is collected from it, so it has them again as soon as the other lease ends.
- A lease of a run with no scope of its own lends nothing, since part of its work is in the run's scopes and its use cannot be told.

[ADR 0050](0050-a-stated-least-is-booked-until-more-is-used.md) changes when this loan applies and to whom: a lease that states its least is booked that from its start, and a caller's `--min-jobs` under `--jobs` lets its lease lend.
