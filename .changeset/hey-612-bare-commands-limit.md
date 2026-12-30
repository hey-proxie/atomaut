---
"atomaut": minor
---

A command a worker starts without `atomaut budget run` is now held to 4 GiB, shared with the run's other bare commands, in a group beside the agent: the kernel kills the command, never the agent. Exit code 137 or `Killed` means one outgrew it; start it under `atomaut budget run --memory=<size>`. A reviewer's run is unchanged.
