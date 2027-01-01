`atomaut eval calibrate` scores a captured case by the tests that tell its merged solution from its untouched base, marks a case it cannot score with the reason, and `eval run` scores by that. The table of the 20 pilot cases is in `evals/pilot/`.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-eval/calibrate src/ticket-eval/run/judge-tests.test.ts src/ticket-eval/run/test-report.test.ts src/ticket-eval/run/run-scoring.e2e.test.ts src/ticket-eval/report.test.ts src/ticket-eval/command.test.ts
```
