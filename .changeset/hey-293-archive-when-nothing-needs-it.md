---
"atomaut": patch
---

On a tracker past 85% of its issue limit, a closed ticket that no open ticket is related to is now archived an hour after it closed, and duplicate tickets are archived too. `write_tickets` is held only when the room under the limit is used up, not from 90%.
