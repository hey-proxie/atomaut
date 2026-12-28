A host whose host file declares no project (ticket-only or bare) is no longer checked for the `gh` wrapper at start, so it no longer logs `ERROR gh wrapper: cannot be checked` (HEY-522). Every other host file, an unreadable one included, is checked as before.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/server/start-up-check.test.ts src/ticket-mode/server/start-up-check.e2e.test.ts
```

Mutation: in `src/ticket-mode/server/start-up-check.ts` remove the line `if (await isHostWithoutProject(hostPath)) return;`, and the HEY-522 tests for the ticket-only and bare hosts fail.
