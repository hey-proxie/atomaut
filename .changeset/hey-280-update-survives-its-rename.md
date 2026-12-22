---
"atomaut": patch
---

An update that renames the service it runs in no longer ends itself, and a rename that was cut short is finished by the next update. Moving `~/.agent-org` and the state folders leaves a link at each old path, so live runs keep working, and every old path in the host file is rewritten, or no folder moves and the update says why. The old `agent-org` command is removed once no run needs it.
