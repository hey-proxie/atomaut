HEY-641 step 1 of 4: the rules of a competition between two builds of one ticket, its record and limits, and an offline simulator. Nothing starts a competition yet, so the board behaves as before.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/competition
node scripts/trials/competition.ts
bash -c '! git grep -l "ticket-mode/competition/\|\.\./competition/" -- src ":!src/ticket-mode/competition"'
```
