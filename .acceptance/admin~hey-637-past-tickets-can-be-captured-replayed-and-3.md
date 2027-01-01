`atomaut eval run` runs two versions of atomaut on captured cases in sandboxes, with a fake builder by default and a live one only behind `tickets.evalLive` (HEY-637, step 3 of 4). The isolation and cleanup cases need a host where `bwrap` can make a sandbox, and are skipped where it cannot.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-eval/run src/ticket-eval/command.e2e.test.ts src/ticket-mode/settings/settings.test.ts
```
