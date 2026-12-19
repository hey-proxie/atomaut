The pre-PR review gate reads the `git` calls the shell would run, as the `check:changed` gate already did, and no longer reads every `git` in the text. A search for a push, a heredoc body or a commit message that says push, and a pull request body that mentions a commit are no longer held, logged or refused. A quoted `git` word (`"git" push`) and a heredoc piped to a shell are still read as the pushes they are, by both gates.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/git-commands.test.ts src/ticket-mode/hook.test.ts src/ticket-mode/check-gate.test.ts
```

Consumer-declaration: none -- no existing host file changes meaning. Only how the ticket-mode hook reads a Bash command moves.
