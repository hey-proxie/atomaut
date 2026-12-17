A re-review that ended without posting its verdict is retried (HEY-145). The head already carries the review the re-review answers, so what counts is what was posted since the re-review started (`reviewPostedSince`). Such a head gets the first review's cycle: its verdict file is posted again (only one written since the re-review started), else its reviewer is prompted once, then one fresh re-review is started (no round counted), then a retry is scheduled every `VERDICT_RETRY_MS`. A verdict the door refused stays a stand-off (A11-290). The fresh re-review keeps the look of the one it stands in for, so a reply or edit that arrived since is still new; `startedAt` says when the running reviewer was started. A re-review a person or the board restarts counts its own attempts.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-rereview-unposted.test.ts src/ticket-mode/pool-resume-reviewers.test.ts src/ticket-mode/reviewer-after-restart/restart-reviewers.test.ts
npm run typecheck
```

Mutation: put `if (ctx.reviewerReposts.delete(key)) rememberReviewers(ctx);` back as the whole `posted` branch of `lookAt` and most cases of `pool-rereview-unposted.test.ts` fail.

Consumer-declaration: none -- no host file key changes; the reviewer memory file gains an optional `since` per repost and `startedAt` per look; an older board ignores them.
