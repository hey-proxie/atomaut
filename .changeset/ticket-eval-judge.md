---
"atomaut": patch
---

`atomaut eval` has a blind judge for two builds of one task (`judgeBuilds`), which no command calls yet and which asks a model only while `tickets.evalLive` is on, and a pilot list of 20 merged tickets in `evals/sets/pilot.json`.
