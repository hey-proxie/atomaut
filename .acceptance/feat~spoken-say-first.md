`SPOKEN_PERSONA` (the lines every spoken order carries) and the ticket liaison's brief both ask for a one-line reply saying what is about to be checked before any read, then the answer.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/messaging/spoken-persona.test.ts src/messaging/converse.test.ts src/ticket-mode/liaison/seat.test.ts
```

Mutation: drop the line from `SPOKEN_PERSONA` and "a spoken order asks for a one-line reply…" fails (it reads the order a spoken message produces, against a literal); drop it from the brief alone and `seat.test.ts`'s brief-mirrors-persona check fails.

Consumer-declaration: none -- no setting or host file key changes.
