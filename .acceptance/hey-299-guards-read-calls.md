The ticket-mode hook's review gate, planning refusals and draft rule act on the calls the shell would run. A command that only mentions a push, a commit or opening a pull request passes; one that runs them, directly or through a script a shell is handed, is still refused.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/hook-mentions.test.ts src/ticket-mode/git-commands.test.ts
```

Mutation: make `heldCommand` test the command's text again, and the "only names" test of `hook-mentions.test.ts` fails.

Consumer-declaration: none -- no host file key changes. `DenyRule` gains `readsCalls`, which only the built-in planning rules set.
