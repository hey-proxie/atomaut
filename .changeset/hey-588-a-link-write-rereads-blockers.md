---
"atomaut": patch
---

A `blocks` link that `link` or `unlink` writes is known to the board at once (HEY-588): the blocked ticket's blockers are read again as soon as the tracker has answered, so a ticket whose last blocker was removed starts, and a newly linked one is held. When that read fails, the tool's answer says so.
