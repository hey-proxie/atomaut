---
"atomaut": minor
---

A run's browser now stays in the run's scope, and `budget run` holds a command to its memory.

- The D-Bus session bus is off (`DBUS_SESSION_BUS_ADDRESS=disabled:`) in every pane the board opens, in a run's `atomaut budget run` command and in a ticket process. `systemd-run --user` works as before; `busctl --user` does not.
- A command `budget run` starts in a run is stopped with exit code 137 when it grows past its lease and headroom (half the lease, 2 to 4 GB), with the reason on stderr.
- The board stops a Chromium or Chrome scope of its runs that has no living parent.
