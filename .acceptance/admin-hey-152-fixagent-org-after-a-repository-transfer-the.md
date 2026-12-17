After a repository is transferred, a pull request a run recorded under the old name (`https://github.com/a11ign/agent-org/pull/7`) is the same one the code host lists under the new (`https://github.com/hey-proxie/atomaut/pull/7`) (HEY-152). The queue records the move (`repoMoves`), learned by the hourly transfer check from each clone's origin and from the repositories a held pull request names, and keeps it after the origin is repointed. `heldBy` compares through it, so the stalls sweep raises no stall with no ticket, approval coverage keeps the ticket key, and the reviewer finds the run. `applyMoves` rewrites the whole-address strings of the queue, the reviewer memory file and the pool's own copies, and `newPoolContext` reads the memory with the moves applied, so a reviewed head keeps its look.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/repo-moves src/ticket-mode/repo-holds/transfer-check.test.ts src/ticket-mode/stalls/sweep.test.ts src/ticket-mode/pool-approval-coverage.test.ts src/ticket-mode/pool-standoff-record.test.ts src/ticket-mode/queue.test.ts
npm run typecheck
```

Mutation: make `heldBy` compare with `samePull` alone and the HEY-152 cases of `sweep.test.ts`, `pool-approval-coverage.test.ts` and `pool-standoff-record.test.ts` fail; make `newPoolContext` skip `moveReviewerMemory` and the restart case of `apply.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes; the queue file gains an optional `repoMoves`, which an older board ignores.
