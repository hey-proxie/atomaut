---
"atomaut": minor
---

A long command can take more cores when the host turns calm and give them back when it turns busy: run it with `atomaut budget run --elastic` and ask between items with `atomaut budget share --running=<n>`. Commands without the flag behave as before. `atomaut budget` and the `budget` tool mark a lease that has long held far less than the host could give.
