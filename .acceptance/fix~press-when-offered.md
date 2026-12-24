The Plugins page keeps its controls off after a change until it has read the plugins again. Four presses in `plugins-actions.test.tsx` did not wait for that, so on a busy runner a press could land on a control that was off, and the test then waited for an answer nobody had asked for. They wait now.

Acceptance:
```bash
set -euo pipefail
cd ui && pnpm exec rstest run --config rstest.config.ts --project components src/plugins/plugins-actions.test.tsx src/new-ticket/new-ticket-request.test.tsx
```
