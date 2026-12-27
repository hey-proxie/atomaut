CI runs `npm run lint` and `npm run lint:types` in two jobs side by side, `lint` and `lint-types`, each with a 10-minute limit, and `gate` needs both (HEY-485).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/ci-workflow/ci-lint-job.test.ts src/packaging/ci-workflow/ci-lint-commands.test.ts src/packaging/ci-workflow/ci-job-limits.test.ts src/packaging/ci-workflow/ci-changeset-on-push.test.ts src/packaging/ci-workflow/ci-changeset-on-push.e2e.test.ts
```

Mutation: drop `lint-types` (or `lint`) from `gate`'s `needs:` in `ci.yml` and `ci-lint-job.test.ts` and `ci-changeset-on-push.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
