The board records each stall in starting as a span (`stall-spans.json`, counted by the watchdog's own `noStartForMs`), and `agent-org doctor` decides A11-364's check from it in the `A11-364 check` and `A11-364 record` rows, with no board key.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/span-record/stalls.test.ts src/install/doctor-stall-spans.test.ts src/install/doctor-spans.test.ts src/ticket-mode/span-record/note.test.ts
```

Consumer-declaration: none -- no existing host file changes meaning; the new record file is written by the board and read by doctor.
