# HEY-381: the held-start watch stops a command that loops over heavy children

When a command starts one heavy child after another (a `for` loop, `xargs`, `make`), the pressure watch names that command with what the hold counted for all of its children, and at 10 minutes stops it and what runs below it. A shell whose one heavy command has ended is still not stopped for it.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/watch.test.ts src/ticket-mode/host-pressure/read-notice.test.ts
```
