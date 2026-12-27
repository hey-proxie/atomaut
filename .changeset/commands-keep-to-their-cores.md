---
"atomaut": minor
---

A run and each of its heavy commands are held to their cores by a CPU quota on their scope: a command under `atomaut budget run` to its jobs, a bare command in a run to one core, each plus an equal part of the cores no lease holds. A program that asks Node's `os.availableParallelism()` sees that figure.
