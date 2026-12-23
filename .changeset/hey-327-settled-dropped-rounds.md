---
"atomaut": patch
---

`round-not-done` leaves out rounds that were settled before their merge (HEY-327): the merged head was approved after what was asked and no inline comment is left open, or the round was queued for a notice alone. The board's own `**work-gate, ` records, "Not armed" comments and comments that open by saying they are non-blocking no longer queue a feedback round.
