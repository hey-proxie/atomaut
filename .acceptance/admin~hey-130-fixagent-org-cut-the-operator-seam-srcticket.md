The operator's order (`src/ticket-mode/operator/order.ts`) no longer imports `src/decision-run/run.ts`, so a change to the decision run no longer selects tests through the operator. The structural schema check both read moved, with the same messages and order of checks, to `src/lib/json-schema-check.ts`, which imports nothing. Its line left `KNOWN_SEAMS`.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/packaging/row-mode-cycle.test.ts src/lib/json-schema-check.test.ts src/decision-run/run.test.ts src/decision-run/classes/row-off-board.test.ts src/ticket-mode/operator/sweep.test.ts
```

Mutation: import `checkAgainstSchema` from `decision-run/run.ts` in `order.ts` again (re-exporting it there) and "the ticket side reaches row mode only through a listed seam" fails; swap `typeMismatch` and `allowedMismatch` in `valueMismatch` and "type comes before enum" fails.
