# HEY-697 step 3 of 3: the callers that read, type, press keys and ask for processes

The last callers ask `src/ticket-mode/terminals/`, and `src/packaging/source-guards/herdr-callers.test.ts` keeps herdr's command lines out of the rest of ticket mode.

The block passes when no existing test or test-support file outside `terminals/` is changed (nor `callers-today.test.ts`), and the terminals' tests and the guard pass. The whole suite is CI's `suite` job.

Acceptance:

```bash
git diff --exit-code --name-status --diff-filter=a origin/main...HEAD -- '*.test.ts' '*.test.support.ts' ':!src/ticket-mode/terminals'
git diff --exit-code origin/main...HEAD -- src/ticket-mode/terminals/callers-today.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/terminals/*.test.ts src/packaging/source-guards/herdr-callers.test.ts
```
