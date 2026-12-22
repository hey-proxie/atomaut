A reviewer that retries a provider error, or shows no new output for 10 minutes, is continued up to three times and then replaced, whatever status herdr gives it; a slow reviewer that still writes is left alone; `restart: true` works on a stalled one; one that is not recovered is listed in `needs_attention` (HEY-260).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/atomic-reviewer/progress.test.ts plugins/atomic-reviewer/stalled.test.ts src/ticket-mode/reviewer-stall/sweep.test.ts src/ticket-mode/pull-review-route.test.ts
```

Mutation: make `decide` answer `none` for every look, and the sweep's capacity-pane test fails.

Not checked live: the pane in `plugins/atomic-reviewer/fixtures/capacity-pane.txt` is composed around the line the ticket quotes, not captured from a stalled Codex session.

Consumer-declaration: none -- no existing host file changes meaning. `tickets.providers.reviewer.fallbackModel` is a new optional key, and a host without it replaces a stalled reviewer on the same model.
