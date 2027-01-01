# A command asks for its present share, and what it grows by is lent

A lease of the jobserver was fixed when it was granted, so a long command that started on a busy host stayed small after the host was calm. We let a command opt in (`atomaut budget run --elastic`) and ask between items for the jobs it may have under way now, and the board resizes its lease in that call. What a lease holds above the jobs it started with is lent: a waiting ask and the start of a run may count on it, and the command gives it back at its next ask.

## Considered options

- **A further lease for further items.** Each needs a process of its own to hold it, one command then counts as several sharers, and what one job takes can no longer be learnt from the command's scope.
- **The board tells the command to resize.** It needs a channel into every command, and the board does not know when an item ends, so shrinking could mean killing work.
- **Grown jobs held like any others.** Simpler, but one long command would fill a calm host and hold every queued run until it ended.

## Consequences

- A lease that names a `--min-jobs` also gives back below the jobs it started with, down to that least, to a round that waits for CPU and to an ask that has waited a minute (HEY-526). The command still learns it at its own ask, so nothing is killed.
- For a short while more jobs can be under way than there are cores: a run starts on lent cores before the command's next ask. Memory is never lent.
- A command whose items are long gives cores back slowly.
- Scripts in other repositories rely on `atomaut budget share` printing one whole number of at least 1, so that output must stay as it is.
- A test run's lease is resized by the board itself and books the memory of all its workers, so its growth lends no memory ([ADR 0040](0040-a-test-run-starts-with-more-workers-than-cores.md)).

A lease whose caller named no jobs gives cores back too, whether or not it is elastic ([ADR 0051](0051-a-caller-that-named-no-jobs-gives-back-to-a-fair-share.md)).
