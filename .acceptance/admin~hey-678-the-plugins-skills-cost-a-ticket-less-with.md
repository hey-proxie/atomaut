`atomaut skill-cost` says what each skill costs a ticket session, from the transcripts on the host. Step 1 of 5 of HEY-678.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/skill-cost src/ticket-mode/published-defaults/readme-pages.test.ts
node src/bin.ts skill-cost --sessions 5
```
