---
"atomaut": patch
---

`atomaut update` no longer restarts the monitoring read door every ten minutes. It restarts it for a new release, a changed unit, or a door that does not answer, so another host's figures are no longer cut off while they are being sent.
