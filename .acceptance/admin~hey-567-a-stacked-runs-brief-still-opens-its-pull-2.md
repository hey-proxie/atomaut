HEY-567, step 2 of 2: `pr:open create` sends nothing while the pull request of the branch in the run's `stack-base.json` is open, and sends once it has merged. The record outlives a round that starts, and `ticket:worktree --from` writes it on a reused worktree too.

The block runs the check's cases, one for each verdict, the record's cases, and the worktree command's. On the base the check's module does not exist, and the reused worktree records nothing.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pull-opening/stacked-base-check.test.ts src/ticket-mode/worktree-command.test.ts
```
