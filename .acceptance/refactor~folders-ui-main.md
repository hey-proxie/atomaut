Files of `ui/src/runs`, `ui/src/tickets` and `ui/src/settings` move into folders named for what they do. Only paths change: no line of code differs, and no re-export is left at an old path. No stylesheet and no page's entry component moves: `runs.css`, `tickets.css`, `settings.css`, `RunsApp`, `TicketsPage` and `SettingsApp` are loaded by path. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
pnpm --dir ui install --frozen-lockfile --ignore-scripts >/dev/null
(cd ui && pnpm exec tsc --noEmit -p tsconfig.json)
(cd ui && pnpm exec rstest run --config rstest.config.ts src/runs/actions/publish-model.test.ts src/runs/actions/runs-actions.test.tsx src/runs/actions/runs-publish.test.tsx src/runs/extra-lists/after-merge-list.test.tsx src/runs/extra-lists/findings-waiting.test.tsx src/runs/notices/host-alerts.test.tsx src/runs/pool-bar/ci-weeks.test.tsx src/runs/pool-bar/health-number.test.tsx src/runs/pool-bar/idle-fill-line.test.tsx src/runs/pool-bar/org-checks.test.tsx src/settings/host-file/settings-review.test.tsx src/settings/live-controls/settings-choices.test.tsx src/settings/live-controls/use-choices.test.tsx src/tickets/filters/tickets-filters.test.tsx src/tickets/list/tickets-list.test.tsx src/tickets/list/tickets-readiness.test.tsx src/tickets/page-states/tickets-states.test.tsx src/tickets/page-states/tickets-unreachable.test.tsx src/tickets/queueing/tickets-actions.test.tsx src/tickets/queueing/tickets-queueing.test.tsx src/tickets/queueing/tickets-suggestion.test.tsx)
```
