---
"atomaut": patch
---

A ticket-only or bare host that declares a `stateDir` now has its state written there, and `atomaut state:path` prints that directory. A `stateDir` that is not an absolute path is refused. What such a host wrote under `~/.cache/atomaut` is not moved and is no longer read, including queued handoff messages, flag readings, a recorded account pause and the worktree-removal log. To keep it, stop the services and move those files into `stateDir` by hand before starting them again.
