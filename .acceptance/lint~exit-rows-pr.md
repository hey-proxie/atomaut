The row, outside and ledger commands answer their exit code: a command's function returns its code, or throws a `CommandStopError` with the reason and the code, and only its entry file ends the process.

Every command ends with the same code and the same words on the same stream as before, with the exceptions named here.

- `readClosingReferences` had a `try` that would have caught a throw, so the close-rows commands return their code. The reason still prints before the "after sweep" reading of the rate limit.
- The refusals of a pull request that is not merged, or not into `main`, need a real answer from GitHub, and were read, not compared.
- A crash that nobody expected shows the entry file's `await` in its stack.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/checkout/fresh-fetch.test.ts src/checkout/mark-primary-checkout-program.test.ts src/ci/ci-failure-class-assertions.test.ts src/ci/ci-health-liveness.test.ts src/ci/ci-rerun-on-5xx.test.ts src/close-rows-for-merged-pr/close-rows-arguments.test.ts src/close-rows-for-merged-pr/verify-row.test.ts src/close-rows-sweep/close-rows-sweep.test.ts src/close-rows-sweep/merged-pull-window.test.ts src/gh-ledger/read-groups.test.ts src/gh-ledger/settle-points.test.ts src/gh-ledger/top-queries.test.ts src/host/host-config-events.test.ts src/host/host-config-ticket-only-state.test.ts src/host/node-strips-types.test.ts src/lib/git/git-sandbox.test.ts src/lib/git/print-changed-files.test.ts src/lib/git/status-paths.test.ts src/lib/processes/command-end.test.ts src/outside/outside-nightly.test.ts src/outside/outside-reports.test.ts src/outside/outside-trunk.test.ts src/ownership/answer-label-guard.test.ts src/ownership/order-verify.test.ts src/packaging/closed-row/close-rows-for-merged-pr-closes-none.test.ts src/packaging/closed-row/close-rows-full-form.test.ts src/packaging/closed-row/close-rows-sweep.test.ts src/packaging/closed-row/closed-row-debris-strip.test.ts
```
