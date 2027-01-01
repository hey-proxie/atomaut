HEY-641 step 3 of 4: blind reviewers of a competition, whose findings block only on evidence the stage checks itself. The board does not start a competition, so it behaves as before. No model is called: reviewers are functions and shell scripts. The sandbox cases are skipped where `bwrap` cannot make a sandbox.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/competition
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-eval/judge
node scripts/trials/competition.ts
```
