---
"atomaut": patch
---

A hold `disarm` placed keeps a pull request from merging, not from review: its head is still reviewed, `arm` ends the hold before approval without asking the arm bot, and `disarm` says when no approval covers the head (HEY-468).
