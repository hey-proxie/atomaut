---
"atomaut": patch
---

The board reads the fleet jobs that runs wait on at most 3 at a time, shares a pending read between runs, and tries a dropped connection once more before saying a job cannot be read. `waitingOn` takes up to 40 events (HEY-401).
