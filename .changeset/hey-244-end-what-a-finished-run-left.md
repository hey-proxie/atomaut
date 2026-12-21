---
"atomaut": patch
---

A finished run no longer holds a suite slot for hours (HEY-244). A slot run (`runUnderSlot`, so `check:changed`) that is sent SIGINT, SIGTERM or SIGHUP ends the command and everything it started (SIGKILL after 5 s, or at once when the command has closed), frees its slot, reports a status that is never 0, and starts no command when it was still waiting. The board's minute pass (`keepRunsCapped`) stops the systemd scopes of runs this board has a folder for that no open pane's shell is in (and a `budget run` command's scope of an earlier run), so a finished run's detached processes end. `suite-slot-ceiling.test.ts` kills every process of its scratch slot directories in teardown and bounds its `trap "" TERM` loops. A run that waits for a slot keeps `waiting-<pid>` in the slot directory, and a wait over 30 minutes raises one `long-wait` item for each run that holds a slot, keyed to the holder, saying whether it is finished, running or parked.
