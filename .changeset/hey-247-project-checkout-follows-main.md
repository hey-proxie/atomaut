---
"atomaut": patch
---

The board keeps each project's checkout at origin's default branch (HEY-247). Every ten minutes the clone-install sweep fetches it and, when it has been behind for 10 minutes or the last run failed, runs the project's declared `beforeTick` itself (the work-tick timer that ran it is disabled on the agents host). The Runs page raises a host alert when that command failed, when the checkout is more than 1 h behind, or when it could not be checked for 1 h. The doctor no longer clones a declared repository whose name the code host now answers differently, or does not answer for: it reports it.
