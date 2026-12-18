# HEY-188: a push refused because the pull is in the merge queue holds no repository

A push refused with GitHub's merge-queue words is not an access refusal: `recordPushCheck` records no hold, `settleLostPush` logs `push-check` as `pull-queued` or `pull-merged` and wakes the worker to finish or refile from main. Every hold is a `repo-held` item in `needs_attention` (in the Needs you lane) with the queued runs it holds, and a queued run it holds is no stall. A `push` hold is released by the sweep when its ticket is Done or its pull request merged.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-push-check.test.ts src/ticket-mode/pool-settle-lost-push.test.ts src/ticket-mode/repo-holds/holds.test.ts src/ticket-mode/repo-holds/push-hold.test.ts src/mcp/attention/repo-held.test.ts src/ticket-mode/stalls/detect.test.ts
```

Mutation: make `isAccessRefusal` ignore `isPullQueuedRefusal`, and the merge-queue case of `pool-push-check.test.ts` fails on its first assertion.
