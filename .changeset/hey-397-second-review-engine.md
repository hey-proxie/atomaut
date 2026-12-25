---
"atomaut": minor
---

Reviews go on when Codex's limit is spent (HEY-397). With `tickets.providers.reviewer.fallbackEngine` set to `"claude"`, a review starts on Claude Code while Codex has under 3% of its 5-hour or weekly limit left, or after a reviewer stops on a limit message, and returns to Codex at the reset. Its shell commands run in a `bwrap` sandbox. Every verdict says which engine wrote it. Without the setting, a start while Codex is spent is refused with the reset time.
