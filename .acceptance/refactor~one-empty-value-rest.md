The queue, its followed pull requests, reliability watches, session answers and the tracker's tickets say "nothing" in one way in the code. The files and the answers to other programs are written as before, and older ones are read as before.

Acceptance:

```bash
set -euo pipefail
if grep -rnE 'eslint-disable.*ts-no-null-and-undefined' src/plugins/contracts src/ticket-mode/queue src/ticket-mode/followed-pulls src/ticket-mode/reliability src/ticket-mode/session-asks src/ticket-mode/pool-base-merge src/ticket-mode/pool-settle; then exit 1; fi
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/plugins src/ticket-mode/queue-store src/ticket-mode/queue src/ticket-mode/followed-pulls src/ticket-mode/reliability src/ticket-mode/session-asks src/ticket-mode/pool-base-merge src/ticket-mode/idle-fill plugins/linear/linear.test.ts
```
