# The read notice names a tool shell by the command it was asked to run (HEY-458)

When the heaviest reader of a run is the shell of a Claude Code Bash call itself, the message to the run and the board's log line name the command that shell was asked to run, not its setup preamble.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/host-pressure/read-notice.test.ts
```
