---
"atomaut": patch
---

A test run that starts while memory is short gets 4 workers instead of 1, or its `--jobs` when that is less, so it uses the cores that come free during the run (HEY-552).
