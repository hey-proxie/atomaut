# HEY-325, step 2 of 3: the card and the `review` tool say that a re-review is running

A finished run awaiting review says "the reviewer is looking again at `<head>`" for a pull request under re-review, and a review ask that would start nothing meanwhile answers that a re-review is under way.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/board-view/rereviewing.test.ts src/ticket-mode/pull-review-rereview.test.ts src/ticket-mode/pull-review-route.test.ts
```
