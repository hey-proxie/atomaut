When a review ends, the board ends the run scopes its reviewer started (SIGTERM, then SIGKILL after 10 s), closes a reviewer whose verdict is posted within a minute, and refuses a reviewer the project's whole check (HEY-559).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-reviewers/end-reviewer.test.ts src/ticket-mode/pool-reviewers/end-reviewer-units.test.ts src/ticket-mode/reviewer-stall/first-attempt.test.ts src/ticket-mode/run-scope/end-left-scopes.test.ts src/ticket-mode/run-scope/end-scope.test.ts src/ticket-mode/reviewer-gate/whole-check.test.ts src/ticket-mode/reviewer-gate/search-hook.test.ts plugins/atomic-reviewer/whole-check-rule.test.ts
```

Mutation: replace `leftScopes(scopes, read.value, boardOf(context))` with `scopes` in `src/ticket-mode/run-scope/end-reviewer-scopes.ts`, and the case of a scope an open pane is still in fails.
