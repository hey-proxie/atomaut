---
"atomaut": patch
---

`atomaut process start` gives its command `XDG_RUNTIME_DIR` and the switched-off session bus, so `systemd-run --user --scope` works in it, and records an exit of 0 with the last line on stderr.
