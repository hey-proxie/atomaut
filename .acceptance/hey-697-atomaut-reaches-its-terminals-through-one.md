# HEY-697 step 1 of 3: one interface over a run's terminal

Adds `src/ticket-mode/terminals/`: the interface, herdr's implementation of it, an in-memory double, one list of contract cases run over both, the exact command
lines of each operation, and a record of what today's callers send to herdr. No caller is moved and nothing calls the interface yet.

The block passes when no existing test or test-support file is changed and the new tests pass. The whole suite is CI's `suite` job.

Acceptance:

```bash
git diff --exit-code --name-status --diff-filter=a origin/main...HEAD -- '*.test.ts' '*.test.support.ts'
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/terminals/*.test.ts
```
