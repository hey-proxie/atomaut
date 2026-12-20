The page draw report (`window.__atomautDraw.busy()` in `ui/src/layouts/Shell.astro`) counts a skeleton only when a person can see it: it has a box (no `display: none` on it or an ancestor) and is not `visibility: hidden`. A browser without `checkVisibility` keeps the old `visibility` rule. A11-270's return-visit frame counter uses the same rule.

Acceptance:
```bash
pnpm ui:build && pnpm --dir ui exec rstest run --config rstest.config.ts test/draws/draw-report.page.test.ts test/return-visit.page.test.ts
```

Mutation: restore the old `getComputedStyle(element).visibility !== "hidden"` rule in `busy`, and the hidden-wrapper and the 1024px sidebar cases fail.

Consumer-declaration: none.
