HEY-641 step 2 of 4: the setting `tickets.competitive`, the two sandboxed builders of one ticket, the check of the starting tree and of each candidate, and the patch. The board does not start it, so it behaves as before. The sandbox cases are skipped where `bwrap` cannot make a sandbox.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/competition src/ticket-mode/settings/settings.test.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-eval/judge src/ticket-eval/run
node scripts/trials/competition.ts
```
