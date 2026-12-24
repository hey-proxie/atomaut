A merged pull request that is one part of a plan step (`Part-of: step K of M`, with a `Partial:` line that does not finish step K) queues step K again. The record of finished steps does not change. A part that names another step, or a body with no `Part-of:` line, is answered as before.

Acceptance:
```bash
set -euo pipefail
node --import ./src/test-host-setup.ts --test src/ticket-mode/board-view/step-parts.test.ts src/ticket-mode/step-part-text.test.ts src/ticket-mode/pool-step-parts.test.ts
node --import ./src/test-host-setup.ts --test src/ticket-mode/board-view/repeating-step.test.ts src/ticket-mode/pool-next-pass.test.ts src/ticket-mode/queue/queue-rechoose.test.ts
npx tsc --noEmit -p tsconfig.json
```
