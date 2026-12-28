`atomaut budget` no longer says a suite slot's holder cannot be read while that holder is only starting its command. An empty `/proc/<pid>/environ` of a live process with an unchanged start time is read again, up to 200 reads 5 ms apart. A refused read or a gone process is still unread at once (HEY-547).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/suite-slots/unleased-holders.test.ts src/packaging/suite-slots/unleased-holders.e2e.test.ts
```

Mutation: set `ENVIRON_READS` to 1, and the empty-then-filled test fails.

Consumer-declaration: none -- no host file key or contract changes.
