# A line the approved plan narrows is on the ticket before the building run (HEY-452)

A plan names each line of the ticket it reads narrower under `## Narrowed lines`. The board checks it, a model judges whether the ticket still delivers what it is for, and the board writes it into the ticket's Decisions before the plan is attached. The reviewer's declared-gaps rule accepts a gap such a Decision states in the same words.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/narrowed-lines/narrowed-lines.test.ts src/ticket-mode/pool/checks/pool-narrowed-lines.test.ts src/ticket-mode/pool/standoff/pool-standoff-planner.test.ts plugins/atomic-reviewer/declared-gap-rule.test.ts src/review/review-eval.test.ts src/ticket-mode/brief-text/brief-scope.test.ts
```
