The end-to-end test of `stopChild` waits until the child says it is ready before it stops it. It waited a fixed 200 ms, so on a busy machine SIGTERM could arrive before the child had set itself up to ignore it, and the test failed. No test is removed or renamed, and no program file changes.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/lib/processes/stop-child.e2e.test.ts
```
