On a host with a board, a whole `npm run lint` or `npm run lint:types` starts itself again under `atomaut budget run --single` with a measured booking (`lint` 2G, `lint:types` 6G) and lints in one process (`scripts/whole-lint.ts`, HEY-573). A lint of named files takes no lease and lints those files only. With `CI` set nothing changes. A named file beside a folder or a pattern is refused.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/whole-lint/whole-lint.test.ts src/packaging/ci-workflow/ci-lint-job.test.ts src/packaging/ci-workflow/ci-lint-commands.test.ts src/packaging/check-changed/check-changed-typed-lint.test.ts
```

Mutation: in `leaseWholeLint`, drop `--single` from `ownFlags`, and the first case of `whole-lint.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
