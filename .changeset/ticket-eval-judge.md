---
"atomaut": patch
---

`atomaut eval` has a blind judge for two builds of one task (`judgeBuilds`), which no command calls yet and which asks a model only while `tickets.evalLive` is on, and a pilot list of 20 merged tickets in `evals/sets/pilot.json`. `eval run` no longer repeats a check recipe's dependency install in the sandbox, which failed every pnpm case, and its sandbox resolves `localhost`.
