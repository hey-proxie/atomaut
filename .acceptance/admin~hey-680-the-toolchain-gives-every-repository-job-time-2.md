atomaut adopts the toolchain's job time limits and early end (HEY-680, step 4 of 5): `typecheck` runs `workflow-check`, a pull request's `ci` run ends at its first failure, `gate` says why, and a body edit reruns a run that a body check ended.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/ci-workflow/ci-end-run.test.ts src/packaging/ci-workflow/ci-one-run-per-push.e2e.test.ts src/packaging/ci-workflow/ci-one-run-per-push.test.ts src/packaging/ci-workflow/ci-changeset-on-push.test.ts src/packaging/ci-workflow/ci-job-limits.test.ts src/ticket-mode/pool-checks/end-jobs.test.ts src/ticket-mode/pool-checks/pool-checks.test.ts src/ticket-mode/body-checks/body-rerun.test.ts src/messaging/sources/readers/workflow-runs.test.ts
```
