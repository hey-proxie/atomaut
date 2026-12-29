---
"atomaut": patch
---

On a host with a board, a whole `npm run lint` or `npm run lint:types` now waits for a lease of its memory and lints in one process, so two of them can no longer take the host out of memory. A lint of named files lints those files only and takes no lease (HEY-573).
