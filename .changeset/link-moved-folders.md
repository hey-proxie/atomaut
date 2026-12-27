---
"atomaut": patch
---

A folder kept in memory is found under `TMPDIR` again: a symbolic link of its name is made there, so a program that lists `TMPDIR` for a browser profile, such as to read `DevToolsActivePort`, reaches it (HEY-494).
