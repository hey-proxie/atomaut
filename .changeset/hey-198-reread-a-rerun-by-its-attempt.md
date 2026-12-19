---
"agent-org": patch
---

A completed workflow run that was re-run between two CI sweeps is read again (HEY-198): the code host contract is 4.13, `BranchCiRun` gains an optional `attempt` (GitHub's `run_attempt`), and `readBranchCi`'s `settled` is a map of run id to the attempt the board holds, so a run listed with a newer attempt comes back with its jobs. The card counts the re-run's minutes and the CI-spend hold sees them.
