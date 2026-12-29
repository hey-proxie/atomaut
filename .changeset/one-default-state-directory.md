---
"atomaut": patch
---

A host that declares no `stateDir` now keeps all its state in `~/.local/state/atomaut`. `stateEntryPath` and `atomaut state:path` answered `~/.cache/atomaut` before. `atomaut update` moves each entry of the old folder there, except `tmp`, and leaves a link at each old path.
