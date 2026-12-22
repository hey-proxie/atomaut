---
"atomaut": patch
---

The mechanical phase of the `max-lines` lint burndown: 140 oversized files are split into modules of at most 500 lines, dropping the rule's suppressed reports from 197 to 57. Nothing behaves differently -- each split re-exports the surface it moved or rewrites the consumers to the new module. The remaining reports are a follow-up manual pass, and `src/row-claim.ts` is deferred.