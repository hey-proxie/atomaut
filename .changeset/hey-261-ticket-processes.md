---
"atomaut": minor
---

A run can keep a server for longer than its session: `atomaut process start|list|log|restart|stop` runs a named process that belongs to the ticket. It survives a restart of the session and of the board, is stopped at its time limit or when the ticket ends, and is given up after 4 failed tries, which the run is told. The ticket hook refuses a run `systemctl` and `systemd-run` units, and names this command instead.
