---
"agent-org": patch
---

Ticket mode's local review (`ticket:review-local`) no longer loads `pr-open.ts`, and with it the row-mode modules that file imports. It reads the same base as before.
