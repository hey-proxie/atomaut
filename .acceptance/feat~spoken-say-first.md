`SPOKEN_PERSONA` (the lines every spoken order carries) and the ticket liaison's brief both ask for a one-line reply saying what is about to be checked before any read, then the answer.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/messaging/spoken-persona.test.ts src/messaging/converse.test.ts
grep -q 'The person hears silence until your first reply' src/messaging/spoken.ts && grep -q 'The person hears silence until your first reply' src/ticket-mode/liaison/brief.md
```

Mutation: drop the line from `SPOKEN_PERSONA` and the greps fail; drop it from the brief alone and `spoken-persona.test.ts` (the brief quotes the persona line for line) fails.

Consumer-declaration: none -- no setting or host file key changes.
