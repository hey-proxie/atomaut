---
"atomaut": patch
---

When a command starts one heavy reader after another (a `for` loop, `xargs`, `make`), the pressure watch now stops that command with what runs below it, not only the reader that runs at the time.
