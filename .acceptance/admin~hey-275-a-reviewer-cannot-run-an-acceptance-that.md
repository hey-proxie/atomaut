The three prompts a ticket-mode reviewer is sent say that an install command in an acceptance counts as met when the pull request changes no `pnpm-lock.yaml`, and that every other command runs. The worker's brief and the shipped house notes say to leave install commands out of the `Acceptance:` block (HEY-275, step 1 of 3).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts plugins/atomic-reviewer/prompt.test.ts plugins/atomic-reviewer/port.test.ts src/ticket-mode/ci-spend/rules.test.ts
```

Consumer-declaration: none -- two text constants, each quoted where a neighbouring rule already is.
