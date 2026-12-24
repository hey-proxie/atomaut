---
"atomaut": patch
---

The event receiver answers an oversize delivery with 413. It closed the connection while the sender was still sending, so the sender often saw a dropped connection and not the reason.
