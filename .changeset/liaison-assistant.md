---
"agent-org": minor
---

Ticket hosts: `tickets.liaison.assistant: true` makes the liaison the person's assistant on the machine. The seat starts with `--chrome`, so it has the Claude in Chrome tools, and reads `assistant.md` after its brief: it may open apps and pages, use Chrome, run commands and work with files when asked, without saying each step back first. It asks first only for what cannot be undone or reaches beyond the machine, and three limits stay: it never pushes or merges, never reads out a secret, and never speaks to anyone but the person. Off by default; the seat takes it the next time it starts.
