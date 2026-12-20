# HEY-215: a draw counts as a navigation only when the tab held what the page draws

A navigation that showed a skeleton while a read started with nothing kept is reported as a `first-load`. Outcomes keeps its default week in the tab.

Acceptance:
```bash
npm run ui:build && cd ui && pnpm exec rstest run src/api/session-cache.test.ts src/api/use-poll.test.tsx src/shell/draw-report.test.ts src/shell/use-draw-report.test.tsx src/outcomes/outcomes-page.test.tsx src/shell/sidebar-reads.test.tsx test/draws
```
