---
"atomaut": patch
---

A worker can wait on another ticket's pull request being opened or merged (`"until": "opened"` or `"merged"` on a `ticket` item), so a ticket of several steps no longer holds it until the whole ticket is done (HEY-557).
