https://linear.app/heyproxie/issue/HEY-628/fixboard-filing-one-fault-found-by-two-workers-is-filed-twice-when

Closes HEY-628

Two workers' findings of one fault are filed as one ticket even when their titles share too little: findings, or a finding and an open ticket, that share a file, a quoted name or code span of three words or more, and another path. One worker's findings stay two. The pull request's description holds the proofs, the pair readings and the decisions.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/held/place.test.ts src/ticket-mode/board-filing/held/held.test.ts src/ticket-mode/board-filing/paths-in.test.ts src/ticket-mode/board-filing/settle-group/same-defect.test.ts src/ticket-mode/board-filing/sweep-drain.test.ts src/ticket-mode/board-filing/moved-repository.test.ts src/ticket-mode/board-routes/tracker-write-route.test.ts src/ticket-mode/board-filing/descent/subject.test.ts
```
