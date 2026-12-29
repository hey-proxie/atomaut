A run of `break-check` tries at most 60 faults (`atomaut.breakCheckFaults` in the checkout's `package.json` sets another number), spread over the changed files by their changed lines, the same set every time, and says how many there were and how they were chosen (HEY-575, step 1 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/break-check/choice.test.ts src/break-check/most-faults.test.ts src/break-check/table.test.ts src/break-check/break-check-chosen.e2e.test.ts src/break-check/break-check-chosen-own.e2e.test.ts src/ticket-mode/brief-text/break-check-rule.test.ts plugins/atomic-reviewer/declared-gap-rule.test.ts
```

Mutation: replace `full.length === 0` with `true` in `src/break-check/choice.ts`, and the case of a file with fewer faults than its part fails.
