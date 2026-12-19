A run's merged `Closes` wins over a sibling pull request's `Partial: step N of M` (HEY-202): `declare` in `src/ticket-mode/queue/queue-declarations.ts` returns `closes` when any merged body closes the ticket, before it looks for a step-naming `Partial:`. Within one body nothing changes.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pull-declaration.test.ts src/ticket-mode/repeating-step.test.ts src/ticket-mode/partial-names-own-pulls.test.ts src/ticket-mode/partial-says-nothing-remains.test.ts
```

Mutation: move the `closes` line in `declare` back below the `remains` line, and the HEY-202 pure test and the through-the-pool test fail.

Consumer-declaration: none -- no host file key or contract changes.
