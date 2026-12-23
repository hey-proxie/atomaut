Where the ticket-mode hook's reader cannot follow all a command runs, its review gate, draft rule and planning refusals also match the command's text. The `hey-294-guide-and-brief` changeset names `atomaut`, so `changeset version` runs again.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/hook-mentions.test.ts src/ticket-mode/git-commands.test.ts
```

Mutation: make `mayRun` in `unread-commands.ts` ignore `sure`, and the "cannot follow" tests of `hook-mentions.test.ts` fail.

Consumer-declaration: none -- no host file key changes.
