The merge guard, the merge-flow read, the rerun check and the reviewer look need no lint exception for `null` beside `undefined`, and a read that failed still stops a merge.

Acceptance:

```bash
set -euo pipefail
if git grep -n 'ts-no-null-and-undefined' -- src/merge-guard src/pulls/merge-guard.ts src/pulls/merge-guard.types.ts src/ticket-mode/pool-watch/merge-flow.ts src/ticket-mode/pull-routes/rerun-failed.ts src/ticket-mode/pool-reviewers/reviewer-look.ts; then exit 1; fi
pnpm exec eslint src/merge-guard src/pulls/merge-guard.ts src/ticket-mode/pool-watch/merge-flow.ts src/ticket-mode/pull-routes/rerun-failed.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/merge-guard src/packaging/row-specification/tests-first.test.ts src/packaging/pr-state/a-hold-means-cannot-merge.test.ts
```
