---
"agent-org": patch
---

The Stop hook and the board now count a Workflow run and a skill forked into the background as live background work (HEY-148). A worker that starts one, writes `working` and ends its turn is no longer told that nothing will wake it, and the board no longer reads its run as over while the work runs.
