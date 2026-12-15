On a ticket-only host (a host file with a `tickets` block, no `primary`, no projects), `interrupt:session liaison`, live delivery to the liaison (`prompt:session`'s `promptOrQueue`, with its `/clear`, allowance read and sender lookup) and the listener's drain address `tickets.herdrSession` (`tickets` when the key is absent). A project host, and no host file, keep `org` (HEY-103).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/seat-session.test.ts src/interrupt-session.test.ts src/prompt-session-live.test.ts src/seat-drain.test.ts
```

Mutation: put `"org"` back into `escapeWorking` in `src/interrupt-session.ts`, and the ticket-host cases of `interrupt-session.test.ts` fail; put it back into `typePrompt` in `src/prompt-session.ts`, and the live-delivery cases of `prompt-session-live.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes; `tickets.herdrSession` is read where it already was declared.
