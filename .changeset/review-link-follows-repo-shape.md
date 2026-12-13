---
"agent-org": patch
---

The reviewer can review a main repository that is not a pnpm monorepo with `packages/`: the dependency step of a review tree now follows the repository's shape, not whether its key is empty. Workspace packages of any scope, and workspaces outside `packages/`, resolve to the tree's own sources. A declared package the clone lacks is installed into the tree. Nothing writes into the clone through a link in the tree, and the `ui/` browser step runs only for a `ui/` that declares Playwright.
