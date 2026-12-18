A ticket run's pull request is based on the repository's default branch (HEY-184, step 1 of 3). `pr:open create|edit` and the worker's hook refuse a `--base`/`-B` that is not the default branch (read from `origin/HEAD`, else `main`), refuse every stack subcommand of the `gh` extension, and tell the run to rebase onto the default branch or to wait on the pull request it needs. `stackBaseOf` stacks a run only on a blocker it is already recorded as stacked on, and `stackedStepRuns` answers no run, so the board holds a run behind an open pull request as a wait.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pr-base-rule.test.ts src/ticket-mode/pr-open-ticket.test.ts src/ticket-mode/hook.test.ts src/ticket-mode/board-view.test.ts src/ticket-mode/queue/queue-stacked-step.test.ts src/ticket-mode/overlap-stack.test.ts
```

Mutation: make `baseRefusal` in `src/ticket-mode/pr-base-rule.ts` return null, and the HEY-184 tests of `pr-open-ticket.test.ts` and `hook.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
