---
"agent-org": patch
---

The Stop hook counts a running background agent, so a run can end its turn on `working` while its subagent runs. It counts an agent that a `SendMessage` resumed, and a Bash call that Claude Code moved to the background, the same way.
