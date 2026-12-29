HEY-579: a new-ticket writer may name a label as Linear shows it, `Group › Name` or `Group/Name`. A label the team lacks is left out of the ticket and named in its description, and the writer's brief lists the team's label names. The board's own ticket label is still a hard error.

The block runs the look-up's cases, the filing over a fake Linear, the board's own ticket write, the paged label list, the brief's section and a started new-ticket run, and checks that the two old look-ups are gone. On the base, the grouped-name, left-out and brief cases fail.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test plugins/linear/team-label.test.ts plugins/linear/run-filing.test.ts plugins/linear/tracker-writes.test.ts plugins/linear/setup.test.ts src/ticket-mode/run-filing/label-names.test.ts src/ticket-mode/run-filing/file.test.ts
node --import ./src/test-host/test-host-setup.ts --test --test-name-pattern="HEY-579|HEY-285" src/ticket-mode/pool/reviewers/reviewer-waits-and-queued-writes.test.ts
node -e 'const found = require("node:child_process").spawnSync("git", ["grep", "-nE", "labelIdOf|labelFor[(]", "--", "plugins/linear"], { stdio: "inherit" }); process.exit(found.status === 1 ? 0 : 1)'
```
