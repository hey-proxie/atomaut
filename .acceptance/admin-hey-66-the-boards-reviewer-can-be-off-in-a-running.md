# A reviewer that is on and missing is said until it is mended (HEY-66)

A board whose settings start reviewers and whose pool has none (the gate refused at start, or the activation gave no reviewer) now logs it once an hour, lists a `reviewer-missing` signal in `needs_attention`, draws the sentence on the Runs page and fails doctor's `reviewer starts` row. A refused gate is loaded again in a child once an hour, and once it loads the sentence says that a restart is all that is left.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-missing/sweep.test.ts src/ticket-mode/reviewer-missing/gate-look.test.ts src/ticket-mode/reviewer-missing/gate-look.e2e.test.ts src/install/doctor/reviewer-section.test.ts src/mcp/attention/lanes.test.ts
```
