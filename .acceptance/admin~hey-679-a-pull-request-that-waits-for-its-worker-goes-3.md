Every pull request the board holds says why in one comment on it and in `GET /api/pulls/held`, and changes requested on a pull request queue their round within a minute, or the log says why not (HEY-679, step 3 of 4).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/held-pulls/review-look.test.ts src/ticket-mode/held-pulls/held.test.ts src/ticket-mode/held-pulls/notice.test.ts src/ticket-mode/held-pulls/waits-for.test.ts src/ticket-mode/held-pulls/round-owed.test.ts src/ticket-mode/pull-routes/held-route.test.ts
```

Mutation: in `src/ticket-mode/held-pulls/review-look.ts`, drop the `watch` call, and "requested changes queue a round at the next 30 s look" in `review-look.test.ts` fails.
