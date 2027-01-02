`eval capture` takes the merge base of a pull request's base commit and head as the pre-work commit, and flags a case `merged-diff-redacted` when redaction broke the merged diff (HEY-712).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/github/pulls/past-pull.test.ts plugins/github/rows/plumbing-rows.test.ts src/ticket-eval/capture/capture.test.ts
```
