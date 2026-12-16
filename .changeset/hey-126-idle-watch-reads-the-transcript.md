---
"agent-org": patch
---

A run that wrote `working` and waits only on a background agent is no longer read as idle, so the board no longer prompts it to resume, or replaces its agent and ends the background one. The board now reads an idle run's transcript before its pane, and counts what the transcript shows as running until the run's wait deadline (the `until` of its `working` outcome, else three hours).
