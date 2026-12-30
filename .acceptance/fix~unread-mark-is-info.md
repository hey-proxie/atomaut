A mark of a worker's finding that the board cannot read (`severity`, `step`, `repository` or `single`) is said on a line that ends `level=info`, and the finding is kept. The line of a finding that is dropped states no level.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/agent-filing/found.test.ts src/ticket-mode/board-filing/single-finding.test.ts
```
