---
"atomaut": patch
---

The gate reads lab job records from the playbook's own directory, `~/.cache/a11ign/lab-jobs`, as well as `stateEntryPath("lab-jobs")` (HEY-213). `run-job.yml` spells that path itself, so a host that declares a `stateDir`, or one that took the cache-directory rename, never saw a finished lab job and the row's holder was never woken. A record found in both directories is one record, and an unreadable directory of either still throws.
