# The pressure watch keeps a process it may not read (HEY-460)

A run's process whose `/proc/<pid>/io` is refused is no longer left out. Its disk figure is unknown: on a disk hold with such a process at work, no run is named and no command is stopped. It is never the command stopped.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/host-pressure/unread-processes.test.ts src/ticket-mode/host-pressure/run-processes.test.ts src/ticket-mode/host-pressure/watch.test.ts src/ticket-mode/host-pressure/read-notice.test.ts src/ticket-mode/stalled-commands/unread.test.ts
```
