A run can hold its pull request on purpose (`pr:open --hold`), and only the owner releases it (`release_pr`).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pull-opening/held-pulls.test.ts src/ticket-mode/pull-opening/pr-open-ticket.test.ts src/ticket-mode/merge-holds/on-purpose.test.ts src/ticket-mode/pool-reviewers/held-on-purpose.test.ts src/ticket-mode/hook/held-pulls.test.ts src/ticket-mode/pull-routes/pull-hold-route.test.ts src/mcp/pull-requests/hold-tools.test.ts
```
