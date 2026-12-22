---
"atomaut": patch
---

A run now gets the board's live host file in its Claude Code settings, so `pr:open` no longer fails on an `ATOMAUT_HOST` inherited from a herdr server started before the tool's home moved. A run whose host file cannot be read is not started, and its card says so. An update re-points systemd units (and their drop-ins) that name a path in `~/.agent-org` which is gone and stands in `~/.atomaut` (HEY-258).
