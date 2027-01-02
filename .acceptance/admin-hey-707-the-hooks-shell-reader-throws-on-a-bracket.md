# HEY-707: a nested script no longer closes the bracket around it

A stray `)` in a script nested inside brackets made the ticket hook's shell reader throw, and the hook then allowed the whole Bash call. `callsIn` now opens the script's shell outside the brackets around it. The `)` of a `case` pattern inside brackets no longer closes them either.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/shell-reading/git-commands.test.ts src/ticket-mode/hook/refusals.test.ts
```
