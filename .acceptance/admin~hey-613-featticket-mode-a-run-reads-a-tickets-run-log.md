HEY-613: `atomaut ticket:run-log` prints a ticket's run log, or one kind of event over every log, with no `sqlite3` and no board key. The verifier's brief names it, and `hostRunners` lists `sqlite3`, so a check parked on it goes back to a verifier run.

The block runs the command's tests (each form, output and failed answer, with no `sqlite3` on `PATH`, and no file of the board changed), the hook's, the capability routing on Linux and macOS, and the brief's. On the base there is no command, so its tests do not load, and the routing and brief assertions fail. The hook test passes there too: the hook already let the command through.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/run-log-command.test.ts src/ticket-mode/command-hooks/hook-run-log-read.test.ts src/ticket-mode/after-merge/capability.test.ts src/ticket-mode/after-merge/verify.test.ts src/ticket-mode/after-merge/verify/verifier-brief.test.ts
```
