A merged run whose pull request's declaration is not read yet is Waiting, not Needs you. A refused read, or one not done 10 minutes after the merge, puts it in the lane with the reason, aged from the merge. A run that needs a person for its own reason stays there.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/declaration-wait.test.ts src/ticket-mode/pull-declaration.test.ts src/ticket-mode/board-stop-reasons.test.ts plugins/github/pulls/merged-findings.test.ts
```

Mutation: in `status-and-holds.ts`, delete the line that answers `waiting` or `needs-you` for an unread declaration, and the HEY-408 tests of the waiting state fail.
