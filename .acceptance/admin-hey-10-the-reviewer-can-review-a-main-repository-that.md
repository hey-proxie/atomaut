A review tree's dependency step now follows the repository's shape, not whether its key is empty (HEY-10): a main repository with no `packages/` is reviewed instead of failing with `ENOENT ... scandir '<tree>/packages'`, workspace packages of any scope link to the tree's own sources, and an install into a tree no longer writes into the clone.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/wake/review-dependency-shape.test.ts src/wake-reviewer-instance.test.ts src/packaging/review-tree-package-modules.test.ts src/packaging/review-tree-ui-dependencies.test.ts
```

Mutation: in `linkShapedDependencies` and `linkRootAsync` take `linkReviewDependencies` whatever the tree holds, and every `a tree with no packages/ is linked from the clone` case fails.
