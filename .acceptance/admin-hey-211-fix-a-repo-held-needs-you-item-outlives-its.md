A repo-held run's needs-you item leaves with its ticket (HEY-211). The repo-moves pass takes a queued held run (or one filed elsewhere) off the queue when its ticket is Done, Canceled or a duplicate, with the run log's `removed` event, and `remove` rewrites the list at once, so the item no longer waits for the next sweep. A queued held run whose stamped plan went stale is planned again at the tracker refresh, since a held run never starts to be planned at its start; `heldRepoOf` no longer holds a planning run, which changes no repository.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/repo-holds/settled-held.test.ts src/ticket-mode/repo-holds/stale-held-replan.test.ts src/ticket-mode/repo-holds/holds.test.ts src/ticket-mode/repo-holds/moved-signals.test.ts
npm run typecheck
```

Mutation: drop the `withoutSettled` call from `syncRepoMoves` and the Canceled and Done cases of `settled-held.test.ts` fail; drop the `syncRepoMoves` call from `remove` and its remove case fails; drop `followQueued`'s re-plan and the first case of `stale-held-replan.test.ts` fails; drop the `entry.plan` exemption in `heldRepoOf` and the `holds.test.ts` case fails.

Consumer-declaration: none -- no host file key or contract changes.
