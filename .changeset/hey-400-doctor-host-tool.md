---
"atomaut": patch
---

`doctor` fails a host.json `tool` that is not the installed version, an update moves it to the installed link, and `atomaut tool:check --fix` mends it by hand, changing only `tool` and the `gh` wrapper. The tool-version reading takes its tags from the install's mirror.
