---
"agent-org": minor
---

New command `agent-org herdr:restart-check <dir>`: restart a scratch herdr under two stand-in runs, resume them with the board's own restart pass, and write what it saw into `<dir>`. The scratch herdr runs in a transient user unit of its own, so a verifier run can see a restart under live runs without restarting the host's herdr. It needs herdr and a systemd user manager. `tailscale serve status` is read into the report and never changed.
