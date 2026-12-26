---
"atomaut": patch
---

One failed read of the host (its kernel log, its `/tmp` listing) is logged as information, and the second in a row as an error. Until now the first was an error, and one that went on failing was never logged again.
