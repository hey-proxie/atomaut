---
"atomaut": patch
---

A test run no longer changes a real service: `launchctl` and `systemctl` calls that change one are refused before anything starts, unless the test reaches a stand-in or names units of its own (HEY-373).
