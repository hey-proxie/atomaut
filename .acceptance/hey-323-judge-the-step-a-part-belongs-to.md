# HEY-323: the reviewer judges a pull request against the plan step it is part of

A step that takes several pull requests had each part judged as the last step finished. The board now works out the step from the body's `Part-of: step K of M` line and the steps already merged, and tells the reviewer which steps are merged.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/judged-step.test.ts src/ticket-mode/judged-step-brief.test.ts plugins/atomic-reviewer/prompt-judged-step.test.ts plugins/atomic-reviewer/prompt.test.ts src/ticket-mode/worker-files.test.ts
```
