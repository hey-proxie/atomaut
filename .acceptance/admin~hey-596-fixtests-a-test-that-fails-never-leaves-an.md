A test that fails or is killed leaves no process of the suite-slot idle file running. Each idle run leads a process group that the cleanup ends, every process ends by itself within 60 s, tests that read `/proc` are skipped where there is none, and a source guard refuses an endless loop with no end of its own.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/packaging/suite-slots/suite-slot-idle-leftovers.e2e.test.ts src/packaging/suite-slots/suite-slot-idle.e2e.test.ts src/packaging/source-guards/endless-loops.test.ts src/lib/test-runs/needs-proc.test.ts src/packaging/test-leftovers-macos/test-leftovers-macos-workflow.test.ts
```

Consumer-declaration: none -- test code, test support and one CI workflow; nothing that ships to a consumer changes.
