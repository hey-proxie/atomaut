---
"atomaut": patch
---

`needs_attention` now lists a `release-failed` item when `release.yml` fails on a served repository's default branch, with the first error line of the failed job, and drops it when a later release succeeds (code host contract 4.16, `readWorkflowStanding`).
