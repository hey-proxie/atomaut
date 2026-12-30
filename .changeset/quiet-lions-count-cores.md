---
"atomaut": patch
---

A command that works in a scope it made itself is no longer read as idle: the cores its process tree uses count for its lease, in the rule that gives unused cores back and in `atomaut_cores_lease_used` (HEY-603).
