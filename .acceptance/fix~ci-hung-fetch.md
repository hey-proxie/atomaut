Every workflow that downloads with git ends a download that has stood still for 60 seconds, instead of waiting for its job's time limit.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/workflow-stalled-fetch.test.ts
```
