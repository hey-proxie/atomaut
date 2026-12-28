A command run in a test's own process no longer captures the report frames `node --test` writes to stdout, so no result is lost and the command's output is its own (HEY-517).

Each pair of `node --test` runs below reports the same number of tests: with process isolation (the default) and without it.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/mcp/server.test.ts
node --import ./src/test-host/test-host-setup.ts --test --test-isolation=none src/mcp/server.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/install/onboard/onboard-transcript.test.ts
node --import ./src/test-host/test-host-setup.ts --test --test-isolation=none src/install/onboard/onboard-transcript.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/lib/stand-ins/in-process-command.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/stand-ins/in-process-command.test.ts src/lib/stand-ins/in-process-command.e2e.test.ts
```
