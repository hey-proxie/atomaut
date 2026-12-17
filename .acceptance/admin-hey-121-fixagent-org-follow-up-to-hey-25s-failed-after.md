# HEY-121: a `Runner:` prefix names no owner

`ownerOf` reads no owner from a line whose text before the first colon is `Runner`, and tries no later form. The After-merge comment and the person's list print the recorded runner ("run by an agent") where a stored owner is "Runner". Nothing stored is rewritten.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test --test-name-pattern="HEY-121" src/ticket-mode/done-when.test.ts src/ticket-mode/ticket-comments.test.ts src/ticket-mode/board-view.test.ts
```
