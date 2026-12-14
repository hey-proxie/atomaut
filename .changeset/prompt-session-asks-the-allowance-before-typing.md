---
"agent-org": patch
---

`prompt:session` no longer types an order into a seat that is out of usage allowance, or while the account's Claude allowance is paused: the order is queued, and the tick delivers it once the allowance is back.
