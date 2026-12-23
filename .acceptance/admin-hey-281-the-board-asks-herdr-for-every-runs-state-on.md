# HEY-281: a run herdr says changed is looked at at once

The board keeps one subscription to the tickets session's events. An event makes a quick look at the runs, which settles a run that stopped with an outcome, reads one that blocked, and notes one that is missing. It never ends a run for what is missing. The 30 s pass is unchanged.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/herdr-events/subscription.test.ts src/ticket-mode/herdr-events/looks.test.ts
```
