---
"atomaut": patch
---

`pr:open create` sends nothing from a tree built on another branch (`stack-base.json`) while that branch's pull request is open, or before its work is known to have merged. The record now stays across a run's rounds, and `ticket:worktree --from` writes it on a reused worktree too (HEY-567).
