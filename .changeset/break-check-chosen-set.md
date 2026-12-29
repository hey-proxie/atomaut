---
"atomaut": patch
---

`break-check` tries at most 60 faults a run, spread over the changed files by their changed lines, and says how many there were and how they were chosen. A project sets the number as `atomaut.breakCheckFaults` in its `package.json`.
