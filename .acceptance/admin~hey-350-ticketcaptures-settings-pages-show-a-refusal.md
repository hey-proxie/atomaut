`ticket:capture`'s throwaway host file is now ticket-only (no `projects`, no `primary`), so captured Settings pages show no refusal banner, only the note that the machine declares no project.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/capture.test.ts src/ticket-mode/fault-injection/fixture-instance.test.ts src/ticket-mode/loop-minutes.test.ts src/ticket-mode/capture-command.test.ts
```
