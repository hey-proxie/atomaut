A lockfile change that adds an entry published inside pnpm's 1440-minute release-age window is held by a new `release-age` CI job that `gate` needs, and the board's clone-install sweep refreshes each clone's `node_modules` from origin's lockfile when it moved, only after the same check passes. The rule itself is unchanged.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/release-age/release-age.test.ts src/release-age/ci-job.test.ts src/ticket-mode/clone-install/refresh.test.ts src/ticket-mode/clone-install/sweep.test.ts src/ci-changeset-on-push.test.ts
```
