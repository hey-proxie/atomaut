The assistant liaison can write, including to other people, after a read-back and a yes.

What happened (2026-12-17, the owner's MacBook): asked to reassign a Linear ticket, move it to QA and post a comment, the liaison refused, citing its limit "never speak or write to anyone but the person". The owner wants it able to do anything, with a confirmation before every write.

The acceptance criteria, and the test that proves each:

- The assistant brief allows writes, Linear changes and messages to others included, only after the step is read back and the person's next message says yes; anything else means no: `the assistant brief lets the seat write, Linear and messages to others included, only after it reads the step back and the person says yes; push, merge and secrets stay barred` (`src/ticket-mode/liaison/seat.test.ts`).
- Push, merge and secrets stay barred, as the two limits: the same test. On the previous brief it fails.

Consumer declaration: none.

Acceptance:
```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp npx -y pnpm@10.34.5 -s exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts
```
