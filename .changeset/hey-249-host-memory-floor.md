---
"atomaut": patch
---

The host keeps a floor of memory free (4 GB, 6 GB when swap is nearly full): nothing is admitted under it, the trace jobs hold a lease of what they were measured to need and are put off when it does not fit, and the board's instance and UI are no longer swapped out. Run `host:install` again to give installed trace units their new OOM score and CPU weight.
