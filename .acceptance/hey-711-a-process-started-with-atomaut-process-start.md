# HEY-711: a ticket process is given the run's gh routing

A process started with `atomaut process start` is given `GH_CONFIG_DIR`, `ATOMAUT_GH_ROLE`, `HERDR_WORKSPACE_ID` and `HERDR_SOCKET_PATH` where the caller's shell has them, so `gh` in it goes out as the same account and App as in the run.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/ticket-process/command.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/ticket-process/command-environment.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/ticket-process/gh-routing.e2e.test.ts
```
