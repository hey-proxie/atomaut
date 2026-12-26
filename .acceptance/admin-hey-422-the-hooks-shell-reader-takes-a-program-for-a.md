# HEY-422: the shell reader finds the program behind `time` and `env -a`

`time -p`, `/usr/bin/time` with its options, and `env -a NAME` / `env --argv0 NAME` no longer hide the program that runs.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/shell-reading/*.test.ts
```
