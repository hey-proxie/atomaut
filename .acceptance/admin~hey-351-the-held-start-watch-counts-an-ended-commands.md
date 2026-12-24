The held-start watch (HEY-159) counts an ended command's disk bytes once. The kernel adds a reaped child's bytes to its parent's `/proc/<pid>/io`, so what the hold had already read of the child is now taken off that parent: bytes from before the hold name no run, and no command is stopped for bytes an ended child moved. A CPU hold is not corrected (HEY-351).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/watch.test.ts src/ticket-mode/host-pressure/read-notice.test.ts
```

Mutation: set `reapedIntoParent` back to false in the constructor of `Hold`, and the three disk tests named `HEY-351:` fail; set it to true for both resources, and the CPU one fails.

Consumer-declaration: none -- no host file key or contract changes.
