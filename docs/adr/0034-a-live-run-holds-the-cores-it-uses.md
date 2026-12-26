# A live run holds the cores it uses, not one each

The jobserver took one core from the host for every live run. A run mostly waits for the model: measured on 2026-12-26, its own scope used 0.16 cores on average, so five runs kept four cores from work that waited. The live runs together now hold what their scopes used over the last 30 seconds, rounded, and at least one core while any is live. A leased command's scope is left out, because its lease already counts it. A run with no figure yet holds one core.

## Considered options

- **One core for several quiet runs.** Simple, but a run that builds outside a lease would still count as almost nothing.
- **Nothing for a run.** Leases would then take the cores that builds outside a lease are using.
- **Each run's use rounded up to a core.** It gives back nothing, since every run uses a little.

## Consequences

- When quiet runs all become busy outside a lease at once, more is under way than there are cores until their use shows, up to 30 seconds later. CPU work then slows. Memory is not affected: the floor and the pressure state are asked first.
- The number of live runs is limited by memory and the board's slots, and hardly by cores.
- A long start that took a core of the reserve gives it back once its run is quiet, so another may follow.
- What an ask is told of the cores the runs hold can change while the same runs live.
