`atomaut doctor --instructions` says which written rules of a repository are enforced, and tells a real gate from advice, a disabled check and a rule that needs judgment (HEY-639, step 1 of 3). It only reads, and `doctor` without it reports as before.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/instruction-audit src/install/doctor/doctor-command.test.ts
```

Mutation: in `atGate` (`src/install/instruction-audit/classify.ts`) return `own` whatever the job does with its failure, and `HEY-639: a lint rule is enforced only at error, and only when it reports the entry's sample` fails.
