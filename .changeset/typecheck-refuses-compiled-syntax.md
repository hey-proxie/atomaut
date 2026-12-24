---
"atomaut": patch
---

The type check refuses TypeScript syntax that Node cannot run by removing types (`enum`, a constructor's `private x`), which used to stop a program only at start.
