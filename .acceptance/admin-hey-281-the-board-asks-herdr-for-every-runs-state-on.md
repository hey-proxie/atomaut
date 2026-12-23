# HEY-281: a run herdr says changed is looked at at once

The board keeps one subscription to the tickets session's events. An event makes a quick look at the runs, which settles a run that stopped with an outcome, reads one that blocked, and notes one that is missing. It never ends a run for what is missing. The 30 s pass is unchanged.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/herdr-events/subscription.test.ts src/ticket-mode/herdr-events/looks.test.ts
```

## After merge: the live-board figures

Not part of the block above, and it does not block the merge (HEY-281, "Decisions (the planner, 2026-12-23)"). The board starts a verifier run once a release holding this change is installed. That run records passed or failed with evidence (`POST /api/after-merge/HEY-281/<n>`, `"by": "agent"`).

It measures as the "before" comment on HEY-281 did:

1. Sample the running board's children (`/proc/<board pid>/task/*/children`) about every millisecond for 8 minutes, without restarting it, and count the herdr calls by kind.
2. Time the CPU of 50 calls each of `workspace list` and `pane process-info`.
3. On a subscription of its own, time each `idle`, `blocked` or `done` status event to the board's next `workspace list`. A `working` event causes no quick look, so it is left out.
4. Post the figures on HEY-281 beside the "before" comment, with the number of events behind the delay (the "before" sample had 4, `working` included).

It passes when those figures are on the ticket.
