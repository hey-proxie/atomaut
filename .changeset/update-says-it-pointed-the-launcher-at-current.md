---
"agent-org": patch
---

`agent-org update` says `pointed <binDir>/agent-org at <agent-org home>/tool/current` when the host install it runs (A11-354) replaces an org host's launcher that ran something else, such as a stale checkout (A11-310). A person's `host:install` says it too. On a host whose `host.json` names no `tool`, a launcher that runs another copy is now brought onto `current` too: before, `host:install` wrote nothing there, although `command:check` named it as the fix. Such a host is still given no launcher where it has none.
