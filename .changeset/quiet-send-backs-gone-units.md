---
"atomaut": patch
---

The board no longer shows three things as failures that are not: a plan sent back to its planner is logged as info, a failed unit that is gone from its host ends its item, and a path, or a branch with a slash and a hyphen, that a line quotes no longer makes it an error (HEY-454). On a host that ships with Vector, `atomaut update` brings that last rule to it.
