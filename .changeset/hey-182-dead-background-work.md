---
"agent-org": patch
---

Background work launched by a Claude process that has since been replaced (host boot, herdr restart, reseat) is no longer read as live (HEY-182). The board reads when the pane's Claude process started from `/proc`, and a shell, Monitor, agent or Workflow run launched before it no longer holds the idle watch's resume or fresh agent, or shows the card as Waiting. A start time the board cannot read changes nothing.
