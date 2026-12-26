`check:changed` now runs CI's typed lint (`lint:types`, `eslint.types.config.ts`) over the changed files, so a fault such as #2922's fails before the push. In CI, `lint:types` also runs when the first lint step failed, and a test fails when CI's `lint` job gains a lint command `check:changed` does not run (HEY-449).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed/check-changed-typed-lint.e2e.test.ts src/packaging/check-changed/check-changed-typed-lint.test.ts src/packaging/check-changed/check-changed-stages.test.ts src/packaging/ci-workflow/ci-lint-commands.test.ts src/packaging/ci-workflow/ci-lint-job.test.ts
```

Mutation: add `- run: npx stylelint src` to the `lint` job of `ci.yml`, and `ci-lint-commands.test.ts` fails on its first assertion.

Consumer-declaration: none -- no host file key or contract changes.
