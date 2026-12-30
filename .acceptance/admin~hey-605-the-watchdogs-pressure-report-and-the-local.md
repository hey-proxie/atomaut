The watchdog's pressure report and the local budget estimate look at the host once, in a process of their own, so they had no share of processors in use and called a held run's load the host's. Both now read `/proc/stat` a second time, 2 s later, when the load is past the cores or `cpu some` is at its mark.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/watchdog.test.ts src/ticket-mode/host-pressure/lone-sample.test.ts src/ticket-mode/jobserver/share-seams.test.ts
```
