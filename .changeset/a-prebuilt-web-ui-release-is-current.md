---
"agent-org": patch
---

A herdr web ui that downloads a prebuilt release (0.5.x) is now read as built. Before, every `agent-org update` took it for broken and ran `herdr plugin install` again, leaving another copy of the plugin on disk each time, and the terminal service ran the source that is never built. The terminal service now runs a copy of the release under `~/.agent-org/terminal/releases/`, and **the next update rewrites its unit and restarts it**. A plugin with neither a release nor a build is repaired with its own install action, and an install that did not take is not run again for the same release: `agent-org doctor --fix` tries it again.
