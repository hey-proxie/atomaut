---
"atomaut": patch
---

The ticket-mode hook builds each handed-on script only when it reads it, so a long run of runner names (`env -a eval`, repeated 1,000 times) is judged in about 4 s of CPU instead of 27 s. No verdict changes.
