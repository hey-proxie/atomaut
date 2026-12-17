A run that reads Awaiting review names what it waits on, whatever its outcome kind (HEY-105). `mergeWait` in `run-reason.ts` answered only for outcome `reviewed`; a `ready-pr` run read Awaiting review with no wait line, so `ticket:card` showed only the critical-path line. It now answers for every finished run whose status is Awaiting review except a draft (which waits for its Approve): `review: none yet at <head>`, `changes requested at <head>`, `checks red: <names>`, `checks not passed: <names>`, or `not read yet`. The wait comes before the critical-path line, and `ticket:card` and the Runs page read the same note.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/card-command.test.ts src/ticket-mode/board-view.test.ts src/ticket-mode/fault-injection/stuck-runs.test.ts
```

Mutation: restore the `outcome?.kind === "reviewed"` gate in `mergeWait` and the HEY-105 cases in `card-command.test.ts` and the rewritten `ready-pr` assertion in `board-view.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
