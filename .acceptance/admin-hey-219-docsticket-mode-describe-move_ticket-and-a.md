`docs/guide/ticket-mode.md` now says why a repository is held, what becomes of its queued runs and of new tickets for a moved repository, and how to move a queued run with `move_ticket` (HEY-219).

Acceptance:
```bash
grep -n 'Held back because its repository is held' docs/guide/ticket-mode.md
test "$(grep -c 'move_ticket' docs/guide/ticket-mode.md)" -ge 1
grep -n '(other-machines.md)' docs/guide/ticket-mode.md
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/readme-pages.test.ts
```

Consumer-declaration: none -- documentation only.
