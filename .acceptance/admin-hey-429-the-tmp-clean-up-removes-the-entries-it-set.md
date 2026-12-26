The `/tmp` prune finishes the directories the board's sweep set aside (`.org-sweep-*`), at any age, and both clean-ups open an unlistable folder inside them that the agent user owns. The prune's report states a level on each line that names a path (HEY-429).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/set-aside.test.ts src/packaging/prune-tmp/set-aside-entries.test.ts src/ticket-mode/run-environment/legacy-temporary.test.ts src/monitoring/own-journal/own-journal.test.ts
```
