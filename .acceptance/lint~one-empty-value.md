A type says "no value" in one way, and a default stands where its parameter is declared. ESLint refuses the opposite with `clean-code/ts-no-null-and-undefined` and `unicorn/prefer-default-parameters`; the second reads types, so it has a run of its own, `npm run lint:types`, in the `lint` job. No comment turns the second off any more. One test title changed with its case: a board reading whose `offers` was null now leaves it out.

Acceptance:
```bash
set -euo pipefail
[ "$(git grep -E 'eslint-disable.*prefer-default-parameters' -- src plugins scripts ui | wc -l)" -eq 0 ]
[ "$(git grep -E 'eslint-disable.*ts-no-null-and-undefined' -- src plugins scripts ui | wc -l)" -le 233 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/ci-workflow/ci-lint-job.test.ts src/packaging/board/board-truth-offer-key.test.ts src/packaging/work-gate/closes-and-primary-checkout.test.ts src/packaging/work-gate/failing-checks-orders.test.ts src/packaging/shadow-reads/shadow-reads-round-trip.test.ts src/routes/engineer-escalation.test.ts src/routes/triage-provider.test.ts src/review/review-trust.test.ts src/row-claim/claim-scope-hash.test.ts
```
