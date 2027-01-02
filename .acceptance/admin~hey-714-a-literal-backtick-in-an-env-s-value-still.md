# HEY-714: a literal backtick in an env -S value hides no push

A value of `env -S` that holds a backtick or `$(` is read both ways: as the outer shell's to fill in, and as the text `env` is given. The block passes when the tests pass.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/shell-reading/shell-handoffs.test.ts src/ticket-mode/shell-reading/git-commands.test.ts
```
