A memory folder, or a file in one, that has gone by the time the board reads it is no longer logged as an error (HEY-500). Any other failure is logged as before. The removal of an over-ceiling entry also goes past a file inside it that goes by itself, so it finishes and is logged as removed.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/memory-folder/limits.test.ts src/test-host/private-temporary.test.ts
```
