---
"atomaut": patch
---

The worker's hook no longer starts a `git` for a command whose path happens to contain `-B`: it reads the default branch only when a `gh pr create` or `gh pr edit` names a base.
