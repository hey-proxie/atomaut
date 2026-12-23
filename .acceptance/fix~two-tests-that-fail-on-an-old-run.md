The claim-refusal test runs the claim from a repository of its own, so a newer release never refuses it first, and a slot holder waits for the lock its own probe takes for an instant.

Acceptance:
```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/row-claim-refusal-record.test.ts src/packaging/suite-slot-signal.test.ts
```
