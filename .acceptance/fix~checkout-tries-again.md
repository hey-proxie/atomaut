In the workflow `ci`, every job that checks out gives its first checkout one minute, goes on when that one fails or runs out of time, and then checks out once more with the same settings.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/workflow-stalled-fetch.test.ts
```
