The monitoring guide records the live check of the read door between `agents` and `ai-server` (HEY-592, step 3 of 3). No code changes.

Acceptance:
```bash
grep -F '**Checked on the two hosts, 2026-12-29.**' docs/guide/monitoring.md
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/monitoring-read/route.test.ts src/ticket-mode/monitoring-read/start-line.test.ts
```
