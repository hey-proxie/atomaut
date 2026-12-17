A re-review that ended without posting its verdict is retried (HEY-145). The head already carries the review the re-review answers, so what counts is what was posted since the re-review started (`reviewPostedSince`). Such a head gets the first review's cycle: its verdict file is posted again (only one written since the re-review started), else its reviewer is prompted once, then one fresh re-review is started (no round counted), then a retry is scheduled every `VERDICT_RETRY_MS`. A verdict the door refused stays a stand-off (A11-290).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-rereview-unposted.test.ts
npm run typecheck
```

Mutation: put `if (reviewerReposts.delete(key)) rememberReviewers(ctx);` back as the whole `posted` branch of `lookAt` and most cases of `pool-rereview-unposted.test.ts` fail.

Consumer-declaration: none -- no host file key changes; the reviewer memory file gains an optional `since` per repost; an older board ignores it.
