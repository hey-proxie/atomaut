A host gets only the units its mode uses, and the update's install removes the tool's own units that the host is not shipped (HEY-296, step 1 of 4).

History: full

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/host-units/unit-removal.test.ts src/host-units/host-mode.test.ts src/host-units/unit-asks.test.ts
```

Mutation: drop the `removeUnaskedUnits` call from `hostUnitsUpkeep`, and the first test of `unit-removal.test.ts` fails.

Consumer-declaration: host.json gains the optional key `mode` ("org" or "tickets"); a host without it is read as before unless it has a `tickets` block, no wake ledger and no herdr `org` session.
