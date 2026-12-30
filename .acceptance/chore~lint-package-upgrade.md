The lint package is `@hey-proxie/clean-code-lint` at its main branch (`a89d3cd`), and the source passes it.

- Its rule against a value that may be both missing and `null` now also reads a field inside `Partial<{ … }>`. That reported eight fields in three types of test support. Each now says the empty case by name (`"none"`, `"off"`, `"unreadable"`, `without: ["name"]`), or is a plain optional field where nothing passed `null`.
- `max-lines` stays at 500 for every file, as it was. The package now allows 300, and 500 in a test file; that comes with the last splits.
- No program that runs is changed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/dependency-updates/sweep src/ticket-mode/operator/sweep.test.ts src/ticket-mode/pool/checks/main-green-and-respond.test.ts src/ticket-mode/pool/blockers/blocker-declarations-and-batch-talks.test.ts
```
