---
"atomaut": patch
---

`worktree:whose` classifies the scopes present in the tree instead of a fixed `@hey-proxie` (HEY-212): the root `package.json`'s scope when it has one, otherwise every `@scope` under `node_modules/`, and `@hey-proxie` when it finds none. A consumer's own scope that resolves to another checkout now prints the `resolve OUTSIDE this worktree` line; third-party registry installs under `node_modules/.pnpm/` are summed up in one line.
