# HEY-387: a ticket process gets the runtime directory with the session bus off

`atomaut process start` now gives its command `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS=disabled:`, and records an exit of 0 with the last line on stderr, redacted and cut.

`process.host.test.ts` needs a user systemd, so it is not in the block: run it with `ATOMAUT_HOST_TESTS=1` on a Linux host.

Acceptance:

```bash
d=src/ticket-mode/ticket-process
node --import ./src/test-host/test-host-setup.ts --test $d/command-env.test.ts $d/command.test.ts $d/words.test.ts $d/watched-child.test.ts $d/pass.test.ts $d/supervisor.test.ts
```
