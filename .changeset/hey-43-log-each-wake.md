---
"agent-org": patch
---

Every prompt the board sends a worker for a wait it declared is now a `wake` event in the run's log (HEY-43): why (`finished`, `failed` or `late`), what was waited on (`fleetJob job-4471`, `ciRun owner/repo#9`), and whether herdr took the prompt, with its refusal when it did not. The log is kept after the run's card is dismissed. The run page's Timeline shows each one, the `wake` After-merge watch reads them, and a plan may name `Observe: run-log wake`. How and when a worker is woken is unchanged.
