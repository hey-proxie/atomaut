---
"agent-org": patch
---

`agent-org messaging:check` is a command (HEY-85). The board's health message for a broken `messaging` key already told people to run it, and it was refused as "not a command". It reads the project in the current directory, or `--root=<dir>`, and refuses any other flag.
