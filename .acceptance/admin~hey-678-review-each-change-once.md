# The review gate compares content, not commits (HEY-678, step 2)

A push goes through when every changed file's patch is as the last review saw it, and a later call of the review skill is told which files changed since.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/hook/pre-pr-review/review-content.e2e.test.ts src/ticket-mode/hook/review-gate.test.ts
```
