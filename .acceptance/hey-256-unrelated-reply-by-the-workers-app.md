On a host whose roles are separate GitHub Apps, `repliesSayUnrelated` (`src/ticket-mode/pool-checks.ts`) reads replies by the workers' App as well as the board's own login, so a worker's "not mine" reply reruns the red check once (HEY-256).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-checks-workers-app.test.ts src/ticket-mode/pool-checks-rerun.test.ts src/ticket-mode/pool-checks-reply-clock.test.ts src/ticket-mode/pool-checks.test.ts src/ticket-mode/serve-ticket-only-host.test.ts
```

Mutation: pass `authors: [self]` in `repliesSayUnrelated`, and the first HEY-256 test fails.

Consumer-declaration: none -- no host file key or contract changes.
