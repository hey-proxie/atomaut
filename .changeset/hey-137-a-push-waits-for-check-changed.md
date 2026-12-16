---
"agent-org": patch
---

A ticket worker's push in a repository with a `check:changed` script is now refused until that command has passed on the tree being pushed. `check:changed` records the tree it passed on, and a change to `eslint-suppressions.json` alone makes it lint the whole tree.
