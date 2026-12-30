a11ign/announcement-emulator#455 met every line of its ticket and was sent back only because its run took 5 h 32 min of a 4-hour budget. Time that is spent cannot be given back, so the reviewer now notes it and goes on.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts plugins/atomic-reviewer/declared-gap-rule.test.ts
```

Mutation: leave `TIME_SPENT_RULE` out of `DECLARED_GAP_RULE`, and the test of time spent fails.

Consumer-declaration: none -- no host file key or contract changes; the reviewer's prompt and the `row-review` skill gain two sentences.
