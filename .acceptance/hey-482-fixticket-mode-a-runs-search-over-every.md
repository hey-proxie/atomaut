The ticket hook refuses, before it starts, a recursive search of the home folder, a folder of clones, the worktree root, the tickets folder, the home folder's caches or a data folder at its top, and a verifier run's brief names where the checked ticket's evidence lies (HEY-482, step 1 of 2).

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/wide-search src/ticket-mode/hook/wide-search-hook.test.ts src/ticket-mode/after-merge/evidence-places.test.ts
```
