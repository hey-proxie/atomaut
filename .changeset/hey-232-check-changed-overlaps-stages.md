---
"atomaut": patch
---

`npm run check:changed` runs lint and typecheck beside the tests instead of one after the other (HEY-232). Each stage's output is printed once all have ended, in the order lint, typecheck, tests, under `== <stage> == (<seconds> s)`, and the last line gives the run's time and each stage's. Every stage still runs whatever another does, and the exit code and the stamp are unchanged. Each run that executes appends a line to `check-changed.log` in the suite-slot directory: time, label, wall ms, lint, typecheck and tests ms, test files run, `fallback` or `selected`, `passed` or `failed`.
