# HEY-325, step 1 of 3: a Decisions round the reviewer has settled ends without a worker

A queued round that exists only for a change of the Decisions ends `reviewed` when the reviewer started with the present Decisions has approved every open pull request's head. The card and the Timeline say why, and the merge hold is lifted.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/decision-rounds/settled-by-approval.test.ts src/ticket-mode/dropped-rounds/detect.test.ts src/ticket-mode/board-view/settled-decisions.test.ts
```
