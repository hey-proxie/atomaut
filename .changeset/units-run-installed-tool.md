---
"agent-org": patch
---

The shipped services now run the installed tool (`<agent-org home>/tool/current`), the one the `agent-org` launcher already ran, and no longer host.json's `tool` checkout. A service that ran a frozen checkout could refuse on every start: an event tunnel on a checkout at v0.277.0 restarted about 129,000 times. **The next unattended `host:install` after an update rewrites the shipped units (the old copies are kept as `.bak-<stamp>`), reloads the manager, and restarts once each long-running service whose process still runs other code than the installed tool.** The work-tick unit run from the installed tool no longer carries the `update-tool` step, which pulls a git checkout. A host that names no `tool` renders as before.
