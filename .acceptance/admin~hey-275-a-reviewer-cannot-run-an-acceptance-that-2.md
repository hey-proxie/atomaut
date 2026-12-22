A review checkout whose `pnpm-lock.yaml` is not what the host's clone has installed gets packages of its own, from a store inside the checkout, and the reviewer's environment names that store. A failed install of a changed lockfile refuses the start, and the `review-checkouts` signal lists it. A checkout's note reaches the reviewer's prompt (HEY-275, step 2 of 3).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-gate/own-packages.test.ts src/ticket-mode/reviewer-gate/review-dependency-shape.test.ts src/ticket-mode/reviewer-gate/reviewer-start-async.test.ts src/packaging/review-tree-ui-dependencies.test.ts src/ticket-mode/review-checkouts/sweep.test.ts plugins/atomic-reviewer/prompt.test.ts plugins/atomic-reviewer/port.test.ts
```

Consumer-declaration: none -- `note` is an optional field added to a type core already answers.
