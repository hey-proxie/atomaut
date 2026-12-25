---
"atomaut": minor
---

Before a run starts, the board asks the code host whether it can push where the run works. A repository it cannot push to is held, its queued ticket is moved to the board that owns it (or says why not), and `doctor` names a clone whose origin redirects (HEY-392).
