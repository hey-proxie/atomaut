The Outcomes page shows the scorecard of `GET /api/retro` in a section above its tables: value, n of m, change and notes, a repository picker, and the unknown, empty and failed states (HEY-636, step 4 of 4). The page's browser test (`ui/test/outcomes/outcomes.page.test.ts`) needs the built UI and Chromium, so the block below runs the model, the section drawn in a DOM, and the routes that pass the read on.

Acceptance:

```bash
pnpm --dir ui exec rstest run --config rstest.config.ts src/outcomes src/shell/sidebar-reads.test.tsx src/shell/page-reads.test.tsx
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/after-merge/observe/loop-hour.test.ts src/ticket-mode/outcomes/rollup.test.ts src/ticket-mode/retro-figures/route.test.ts
```
