---
"atomaut": patch
---

The board now learns what a whole break check takes: the memory and CPU time of its copies count in the peak of its lease, as they already do in the budget view. Before, only break-check's own process was learnt, so after three runs a break check could be booked at far less memory than it took. A peak made while the check held more cores than it had copies is shared out over the copies (HEY-520).
