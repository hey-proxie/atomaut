---
"agent-org": patch
---

On a host that runs the installed `<agent-org home>/tool/current`, the tool-version agreement (`host:check` and the org-health `TOOL_VERSION` signal) reads `current`'s version folder as the `tool` runner instead of host.json's tool checkout, which runs nothing there and stayed at its last tag. A `main-<sha>` current reads UNKNOWN, and the release cycle on such a host is 29 minutes (tag lag plus two `auto-update` intervals) (HEY-173).
