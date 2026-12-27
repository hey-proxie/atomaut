---
"atomaut": patch
---

The monitoring store's VictoriaMetrics has 512 MB instead of 128 MB, so it is no longer killed for lack of memory. `atomaut update` now applies a changed `compose.yaml` to the store: only the containers whose settings changed are recreated, the volumes stay, and a file the store does not stay up on gives way to the one before it.
