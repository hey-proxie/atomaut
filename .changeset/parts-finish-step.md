---
"atomaut": patch
---

Pull requests that finish a plan step together, each with a `Part-of:` line and a `Partial:` line that says the step finishes when the others have merged, now finish it once all have merged: the step is not queued again, and the last step completes the ticket.
