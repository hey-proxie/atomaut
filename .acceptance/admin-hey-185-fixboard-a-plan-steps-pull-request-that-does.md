# HEY-185: a plan step's pull request that leaves its ticket open declares `Closes: none — <reason>`

The worker brief and the shipped house notes now tell a pull request that names its ticket with the non-closing word to also carry `Closes: none — step <N> of <M> of <KEY>; <what closes it>`. `pr:open`'s grammar accepts that line beside `Refs <KEY>` and a real `Partial:` line (and refuses it with no `Partial:` line, beside `Closes <KEY>`, or with no reason), and CI's `closes` report lets the ticket grammar judge a body that carries it.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/closes-none-step.test.ts src/ticket-mode/worker-files.test.ts src/install/house-notes.test.ts src/packaging/ci-closes-report-reads-a-ticket.test.ts src/ticket-mode/partial-says-nothing-remains.test.ts
```
