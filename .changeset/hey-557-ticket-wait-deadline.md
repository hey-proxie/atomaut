---
"atomaut": patch
---

A worker's wait on another ticket now ends when the `until` it wrote passes, and the relation the board made for that wait is removed. A relation a person made stays. A refused Start anyway says what holds the run, and for a ticket the `unlink` call that ends the wait (HEY-557).
