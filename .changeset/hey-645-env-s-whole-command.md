---
"atomaut": patch
---

The ticket hook sees the whole command `env -S` runs: `env -S git push` and `env -S gh pr create` now meet the push and pull request gates, and another program's `-S` after `env`, as in `git commit -S`, hides nothing.
