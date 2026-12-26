A verifier run has 60 minutes from its start (was 30) and its brief says so, with `cannot-run-here` / `longer-verifier-run` for a check that cannot fit. The follow-up of a check the board closed because no run gave a result says it "got no result"; a check a run failed still says "failed".

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-tracker/pool-check-runs.test.ts src/ticket-mode/after-merge/verify.test.ts src/ticket-mode/after-merge/checks.test.ts
```

Consumer-declaration: none -- no host file key or contract changes.
