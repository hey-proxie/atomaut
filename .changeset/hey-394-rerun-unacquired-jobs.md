---
"atomaut": patch
---

The board runs a CI job again by itself when GitHub never gave it a machine (HEY-394): after 5, 15, 30 and then every 60 minutes, at most 8 times. Until then no worker is told of it as a red check, and `pr` and `follow_pr` say what it waits for.
