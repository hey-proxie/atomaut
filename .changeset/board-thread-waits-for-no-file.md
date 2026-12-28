---
"atomaut": patch
---

The board no longer stops while a busy disk reads a finished run's outcome file: it reads and writes these files without holding its thread. It also checkpoints its database less often, so a save forces the disk far less often.
