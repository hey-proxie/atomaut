---
"atomaut": patch
---

A break check whose copies only wait starts more copies on the same lease, bounded by its memory, and gives back the cores it cannot use. When the copies compute again no further one starts, and none is stopped. The report says in one line which test files mostly wait, and a time limit reached on a host too busy for it is tried again instead of counted as caught.
