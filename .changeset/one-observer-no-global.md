---
"atomaut": patch
---

The code that timed the old tick's programs is deleted, since nothing has turned it on since the tick was removed. The types of `import-cycles.ts` are in a file of their own, and the guard that watches what a test reads keeps its state on the functions it wraps instead of on `globalThis`.
