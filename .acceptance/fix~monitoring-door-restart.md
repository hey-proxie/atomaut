An update that brings nothing new leaves the monitoring read door running. Before, each ten-minute update restarted it, and a host that was sending its figures at that moment lost them ("other side closed", twice on 2026-12-30).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/read-door/install-door.test.ts
```

Mutation: make `isCurrent` always return false, and the test of a second run of the same release fails on the restart it finds.

Consumer-declaration: none -- no host file key or contract changes. The store's monitoring folder gets one more small file, `door.release`.
