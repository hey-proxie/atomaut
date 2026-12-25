---
"atomaut": patch
---

`doctor` fails a host.json `tool` that is not the installed version, and `atomaut tool:check --fix` mends it, changing only `tool` and the `gh` wrapper. The tool-version reading takes its tags from the install's mirror.
