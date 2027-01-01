# The /tmp folder of the agents host does not fill with Node's compile cache (HEY-664)

The onboard demo test gives its scratch machine a temporary folder inside its throwaway HOME, and the janitor's minute timer removes entries of `/tmp/node-compile-cache` last written over 24 hours ago.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/install/onboard/onboard-demo.e2e.test.ts src/packaging/prune-tmp/compile-cache-entries.test.ts src/packaging/prune-tmp/timer-and-rules.e2e.test.ts
```
