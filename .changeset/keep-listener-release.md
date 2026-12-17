---
"agent-org": patch
---

update: keep the release a self-restarting listener still runs. Since the listener restarts itself at a quiet moment, an update that pruned old releases at once removed the one the listener was still running, and its next message failed with "the queue could not be reached". The listener's note now names its release, and the update keeps that release until the listener has moved off it.
