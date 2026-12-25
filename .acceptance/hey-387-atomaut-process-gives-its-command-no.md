# HEY-387: a ticket process gets the runtime directory with the session bus off

`atomaut process start` now gives its command `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS=disabled:`, and records an exit of 0 with the last line on stderr, redacted and cut.

`process.host.test.ts` needs a user systemd, so it is not in the block: run it with `ATOMAUT_HOST_TESTS=1` on a Linux host.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/ticket-process/command-env.test.ts src/ticket-mode/ticket-process/command.test.ts src/ticket-mode/ticket-process/words.test.ts src/ticket-mode/ticket-process/watched-child.test.ts src/ticket-mode/ticket-process/pass.test.ts src/ticket-mode/ticket-process/supervisor.test.ts
```
