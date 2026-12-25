88 lint rules that were off are on, and no report is hidden by a recorded suppression. The published functions keep their names and the order of their arguments. The list of rules still to adopt can only shrink.

Acceptance:

```bash
node scripts/lint.ts
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/lint-rules-to-adopt.test.ts src/packaging/published-names.test.ts src/ci-lint-job.test.ts
```
