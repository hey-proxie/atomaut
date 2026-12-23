An older copy of the web terminal that holds the terminal's port is ended before the unit is started or restarted, and once in each update; a program that is not such a copy is named and left alone (HEY-296, step 4 of 4).

History: full

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/terminal-holder src/install/service.test.ts
```

Mutation: drop `replaceOldTerminal` from `tool-migrate.ts`, or a name from `SAME_AS_UNIT` in `terminal-holder/holder.ts`, and a test above fails.
