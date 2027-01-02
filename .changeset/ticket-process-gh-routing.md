---
"atomaut": patch
---

A process started with `atomaut process start` is given the run's `gh` routing variables (`GH_CONFIG_DIR`, `ATOMAUT_GH_ROLE`, `HERDR_WORKSPACE_ID`, `HERDR_SOCKET_PATH`), so `gh` in it is no longer refused and goes out as the same account and App as in the run.
