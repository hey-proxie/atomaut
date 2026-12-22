On a tracker past 85% of its issue limit, a closed ticket that no open ticket is related to is archived an hour after it closed, duplicates are archived too, and `write_tickets` is held only when the filing room is used up (HEY-293, step 2 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/tracker-upkeep src/ticket-mode/writer-agent-route.test.ts src/ticket-mode/board-filing/agent-hold.test.ts plugins/linear/archive.test.ts plugins/linear/conformance.test.ts
```

Mutation: make `hasWaited` in `src/ticket-mode/tracker-upkeep/archive-choice.ts` ignore `openRelated`, and "HEY-293: while pressed, a ticket done 2 hours ago with no open related ticket is picked" in `archive-choice.test.ts` fails.

Consumer-declaration: a tracker's closed tickets may now carry `openRelated`; one without it is archived after the same waits as before.
