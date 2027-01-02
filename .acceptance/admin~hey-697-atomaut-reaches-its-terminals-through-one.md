# HEY-697 step 2 of 3: the callers that list, start and close ask the terminals interface

Every caller that lists the runs' terminals, starts or closes one, or works out a pane id from a workspace id, asks `src/ticket-mode/terminals/`. herdr receives the same command lines as before
(`terminals/callers-today.test.ts`, merged in step 1 and not edited). `terminals/callers-terminals.test.ts` drives the moved callers with the double and fails on the base.

The block passes when no existing test or test-support file outside `terminals/` is changed, `callers-today.test.ts` is unchanged and the tests pass. The whole suite is CI's `suite` job.

Acceptance:

```bash
git diff --exit-code --name-status --diff-filter=a origin/main...HEAD -- '*.test.ts' '*.test.support.ts'
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/terminals/*.test.ts
```
