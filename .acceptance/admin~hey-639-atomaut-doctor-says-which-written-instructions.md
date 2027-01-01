The instruction audit also reads skills and the generated planner, worker and reviewer briefs, and a script plants five faults in disposable copies (HEY-639, step 2 of 3).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/instruction-audit src/install/doctor/doctor-command.test.ts
```

Mutation: in `chosenOf` (`src/install/instruction-audit/brief-rules.ts`) drop the sort by count, and `HEY-639: a brief's rule is listed at the line that writes it, a tie going to the file that writes more of the brief` fails.
