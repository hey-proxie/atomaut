---
"agent-org": minor
---

New command `agent-org herdr-upkeep:rows <dir>`: write doctor's herdr plugin row, before and after upkeep, into `<dir>`, on any host and without changing it. The rows come from a stand-in that replays one recorded Mac (herdr web ui installed with no release tag, with v0.4.18 the newest release); it reads no machine. `docs/installing-and-updating.md` says which doctor shows a host's own herdr rows.
