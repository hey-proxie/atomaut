---
"atomaut": minor
---

A declared CI wait can name one job (`{ "ciRun": "<owner/repo>#<id>", "job": "<name>" }`) or one artifact (`"artifact": "<name>"`) of a run: the worker is woken when the job ends or the artifact of the latest attempt exists, and told when the run ends without it. A wait on a whole run also wakes the worker once when a job has failed and the rest have had no runner for more than 15 minutes. The code host contract is 4.14; with an older code host plugin a job or artifact wait reads as one that cannot be read.
