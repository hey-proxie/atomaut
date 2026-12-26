systemd's lines that a unit is starting, has started or finished, is stopping, or has stopped are not errors whatever the unit's description says. They are known by their message ids. The same words without one of those ids, and such a line at a priority of error, are still errors.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/own-journal/own-journal.test.ts
```
