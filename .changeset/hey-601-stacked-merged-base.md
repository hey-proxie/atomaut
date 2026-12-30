---
"atomaut": patch
---

`pr:open create` no longer lets a stacked run through because an older pull request of the base branch merged: the commits of that branch the tree carries must be on the default branch or in a merged pull request's head (HEY-601).
