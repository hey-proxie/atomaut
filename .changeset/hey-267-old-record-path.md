---
"atomaut": patch
---

The work gate reads lab job records only from `<stateDir>/lab-jobs` (`atomaut state:path lab-jobs`), no longer from `~/.cache/a11ign/lab-jobs` as well. The lab playbook must be the version that asks `state:path` (HEY-267).
