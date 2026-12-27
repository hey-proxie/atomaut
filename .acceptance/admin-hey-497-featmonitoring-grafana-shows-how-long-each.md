Grafana has "How work flows" (stage times, pull requests, Codex's allowance), and every dashboard marks deploys and host restarts (HEY-497, step 2 of 3).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-figures src/ticket-mode/retro-figures/kept-answers.test.ts src/ticket-mode/retro-figures/route.test.ts src/ticket-mode/review-limits/limit-words.test.ts src/monitoring/how-work-flows.test.ts src/monitoring/what-holds-us-back.test.ts src/monitoring/project-dashboards/refresh-dashboards.test.ts
```
