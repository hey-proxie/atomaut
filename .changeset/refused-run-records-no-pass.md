---
"atomaut": patch
---

`check:changed` no longer records the passes of a run that a test guard refused (a file over the spawn limit, files left in a TMPDIR, a write to the live host) when another file failed in the same run, so the refused file runs again. The first `check:changed` after the update reuses nothing, once in each checkout.
