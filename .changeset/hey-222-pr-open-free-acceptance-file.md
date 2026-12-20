---
"atomaut": patch
---

`pr:open` no longer tells a later step of a branch to create the `.acceptance/` file an earlier step already merged (HEY-222). When the base holds the branch's file, the refusal names, and writes the body to, the first free `<branch>-2.md`, `-3.md`, and says the earlier file is to be left alone.
