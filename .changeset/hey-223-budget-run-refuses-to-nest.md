---
"atomaut": patch
---

`budget run` refuses to start inside another `budget run`, naming the outer one, instead of passing through; a self-re-launching child can no longer fork-bomb the host (HEY-223).
