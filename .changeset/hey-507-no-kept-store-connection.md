---
"atomaut": patch
---

The board no longer keeps a connection to the metrics store between sends, so a store that closes idle connections does not fail a send of the board's figures or counts.
