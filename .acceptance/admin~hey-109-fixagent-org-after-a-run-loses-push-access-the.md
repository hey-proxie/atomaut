HEY-109: a repository whose pushes are refused, or that GitHub moved, is held, so its queued runs stay queued instead of doing hours of work that cannot be pushed. A run's push check refused twice for the access reason (a 403, `denied`, `forbidden`, `remote:`) records a per-repository hold on the queue (`repoHolds`, by clone key); `nextStarts`, `heldRuns`/`board_status`, the fill log and the card (Blocked, with the hold's sentence) all read it; a passing push check, or `release_repo`, clears it. A clone whose origin names a repository the code host now calls something else (`currentRepositoryName`, contract 4.10, asked at most hourly in the background start reads) is held with where it went.

- A timeout or a network failure holds nothing; a talk session and a run already running are not held.
- `release_repo` is refused for a transfer hold while the clone's origin still names the moved repository.

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/repo-holds/push-hold.test.ts src/ticket-mode/repo-holds/holds.test.ts src/ticket-mode/repo-holds/transfer-check.test.ts plugins/github/repository-name.test.ts src/mcp/repo-hold-tool.test.ts src/mcp/server.test.ts
```

Mutation: remove the `heldRepoOf` clause from `heldForItsOwnReasons` in `src/ticket-mode/queue.ts` and the first push-hold case (the second queued ticket starts instead of staying queued) and the case where a later passing check releases the hold fail; make `recordPushCheck` hold on any error and the timeout case fails; make `checkTransfers` compare case-sensitively and the equal-name case fails.
