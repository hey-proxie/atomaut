`check:changed` fits in a worker command's memory: the tests start once typecheck has ended, and only as many rstest workers start as the command's `memory.max` holds. A run during which a file changed writes no stamp.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed-stages src/packaging/check-changed-workers.test.ts src/lib/check-stamp
```
