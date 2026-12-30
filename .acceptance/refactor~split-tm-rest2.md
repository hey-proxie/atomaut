Fourteen files over 300 lines in `src/ticket-mode` are split by what they do, and each keeps its path. The code is moved, not rewritten: the only program lines that changed besides imports are two paths that are one folder deeper. `shell-reading/shell-syntax.ts` is not split and stays at 329 lines: it is one reader over a shared position, and every cut would make that state public or rewrite its methods. `handoff-queue.ts` ends at 300 lines and `worktree-ready/org-repos.ts` at 299. The clone half of `org-repos.ts` stays there, since the list of blocking calls takes no new file. `selection-funnels.e2e.test.ts` reads the new parts of `outcome.ts` and `ticket-references.ts` too, with one edge of its control updated and one test added. The list of spawns that are not git names `wait-read/fleet-client.ts`, where the fleet client's spawn is now. Two citations of lines in `docs/human-waits.md` are corrected, and `docs/wake-on-event.md` names the new modules. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/messaging/ticket-host-delivery.test.ts src/packaging/seat-orders/fyi-does-not-wake-a-seat.test.ts src/packaging/wake/batch-budget.test.ts src/ticket-mode/partial-pulls/closes-none-step.test.ts src/ticket-mode/partial-pulls/partial-names-own-pulls.test.ts src/ticket-mode/partial-pulls/partial-says-nothing-remains.test.ts src/ticket-mode/partial-pulls/parts-finish-step.test.ts src/ticket-mode/pool-settle/pool-outcome-send-back.test.ts src/ticket-mode/remote-access/connections.test.ts src/ticket-mode/remote-access/connections/entry-rules.test.ts src/ticket-mode/remote-access/remote.test.ts src/ticket-mode/remote-access/remote/reason-redaction.test.ts src/ticket-mode/settings-view/settings-edit.test.ts src/ticket-mode/stop-hooks/hook-writer-stop.test.ts src/ticket-mode/ticket-source/outcome.test.ts src/ticket-mode/ticket-source/ticket-references/reference-lines.test.ts src/ticket-mode/worktree-ready/org-repos.test.ts
```
