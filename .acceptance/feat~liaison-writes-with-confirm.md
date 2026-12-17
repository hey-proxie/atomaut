The assistant liaison can write, including to other people, after a read-back and a yes.

What happened (2026-12-17, the owner's MacBook): asked to reassign a Linear ticket, move it to QA and post a comment, the liaison refused, citing its limit "never speak or write to anyone but the person". The owner wants it able to do anything, with a confirmation before every write.

The acceptance criteria, and the test that proves each:

- An assistant seat is started with `ASSISTANT_WRITES_ASK_FIRST` in its start prompt: any write, including changing a ticket and messaging someone else, only after reading it back and a yes in the person's next message; anything else means no; never push, merge or reveal a secret. A board-only seat is not given it: `an assistant seat is started told to read back every write and wait for a yes ...` (`src/ticket-mode/liaison/seat.test.ts`), through the seat keeper's real sweep and the `agent start` call it makes. Leaving the rule out of the start prompt fails it.
- The brief does not narrow the rule to some writes, nor bar writing to others: the same test.

Consumer declaration: none.

Acceptance:
```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp npx -y pnpm@10.34.5 -s exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts
```
