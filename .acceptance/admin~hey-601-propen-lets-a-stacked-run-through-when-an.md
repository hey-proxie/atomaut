`pr:open create` no longer lets a stacked run through because an older pull request of the base branch merged (HEY-601). The commits of that branch the tree carries (its merge bases with `origin/<branch>`, or the recorded commit once that ref is pruned) must each be on the default branch or in a merged pull request's head.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pull-opening/stacked-base-check.test.ts src/ticket-mode/pull-opening/stacked-base-check.e2e.test.ts
```

Consumer-declaration: none -- no host file key or contract changes.
