The worker's hook reads the repository's default branch, which starts a `git`, only when a `gh pr create` or `gh pr edit` in the command names a base. What it refuses and allows is unchanged.

```sh
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/hook/pull-requests.test.ts src/ticket-mode/pr-base-rule.test.ts plugins/linear/hook.test.ts
```
