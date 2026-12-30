---
"atomaut": minor
---

Workers on a host that ships to the monitoring store can read its log lines and figures: `atomaut monitoring logs|figures` (and the MCP tool `monitoring`) read through the store host's read door, `atomaut errors` there lists every host's failures, and every worker brief names the commands. Stopping the monitoring tunnel on purpose no longer records its unit as failed.
