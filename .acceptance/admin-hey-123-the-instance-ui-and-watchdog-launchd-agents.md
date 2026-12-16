HEY-123: a refused start of the `instance` or `ui` service is not restarted. Both programs exit 2 on a host file the settings refuse and on a port they cannot listen on. The launchd plists of the tool's daemons ask `bin.ts` to exit 0 on a 2, and `bin.ts` does not hand that request on to the program it runs.

The block runs typecheck and lint, then the rule's own cases, `bin.ts` run as launchd runs it, the unit texts of both service managers, the instance's listen failure (the handler alone, and a second instance run whole) and the listener's exit codes.

On the base, `bin.ts` exits 1 for a host file that does not parse and for a port in use, and no `instance` or `ui` plist carries the variable.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/bin.test.ts src/install/refused-exit.test.ts src/install/service-launchd.test.ts src/install/service.test.ts src/install/listener-service.test.ts src/ticket-mode/board-thread.test.ts src/messaging/listen-exit-codes.test.ts src/messaging/ticket-host-messaging.test.ts src/ticket-mode/start-exit.test.ts src/ticket-mode/settings.test.ts src/ticket-mode/request-thread-load.test.ts
```
