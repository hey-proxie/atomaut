---
"agent-org": patch
---

`agent-org update` says `pointed <binDir>/agent-org at <agent-org home>/tool/current` when the host install it runs (A11-354) replaces an org host's launcher that ran something else, such as a stale checkout (A11-310). A person's `host:install` says it too. A host whose `host.json` names no `tool` now gets its launcher from the installed tool's `current` link: before, `host:install` wrote none there, although `command:check` named it as the fix.
