A run's browser stays in the run's scope, and `atomaut budget run` holds a command to its memory (HEY-294, step 1 of 2). The D-Bus session bus is off in every pane the board opens, in a run's budget command and in a ticket process. A run's budget command gets `MemoryMax` of its lease and headroom, and is told why when memory stops it. The board stops leftover Chromium and Chrome scopes.

The unit tests below run anywhere. `src/ticket-mode/jobserver/command-cap.host.test.ts` proves the ticket's two before-merge lines on real systemd; it skips unless `ATOMAUT_HOST_TESTS=1` is set on a Linux host with a user bus: `ATOMAUT_HOST_TESTS=1 node --import ./src/test-host-setup.ts --test src/ticket-mode/jobserver/command-cap.host.test.ts`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/session-bus.test.ts src/ticket-mode/jobserver/command-cap.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/run-scope/end-left-browsers.test.ts src/ticket-mode/ticket-process/command.test.ts src/session-tmp.test.ts
```
