`pr:open` accepts a changed file with a space or an accent in its name: a `## Region`, a plan's `## Paths` and an `Outside-Region:` line read it written whole in backticks, and a quoted path declares only itself.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/region-paths/quoted-paths.test.ts src/ticket-mode/plan-claims/overlap.test.ts src/ticket-mode/plan-claims/overlap-stack.test.ts src/ticket-mode/pull-opening/pr-open-ticket.test.ts src/ticket-mode/paperwork/misses.test.ts src/packaging/pr-open/pr-open-region.test.ts
```
