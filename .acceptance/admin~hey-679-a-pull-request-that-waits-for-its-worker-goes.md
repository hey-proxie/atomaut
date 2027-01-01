An approved pull request thrown out of the merge queue because the queue's time ran out is put back by the board at once, with no round, no rerun and no hold (HEY-679, step 2 of 4). One thrown out for jobs that the default branch had red too waits, and is put back once they pass there. At most two asks for a head; an ask that armed nothing, and a third removal, are named.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue-returns/timed-out.test.ts src/ticket-mode/queue-returns/mended-on-main.test.ts src/ticket-mode/queue-returns/returns.test.ts src/ticket-mode/queue-returns/sweep-return.test.ts src/ticket-mode/followed-pulls/queue-removal.test.ts
```

Mutation: in `src/ticket-mode/queue-returns/causes.ts`, make `mendVerdict` answer `mended` always, and "red on main now gets no round" in `mended-on-main.test.ts` fails.
