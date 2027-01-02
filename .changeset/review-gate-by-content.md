---
"atomaut": patch
---

The pre-PR review gate compares content instead of counting commits: a push goes through when every changed file's patch is as the review last saw it, and a later review is told which files changed since (HEY-678).
