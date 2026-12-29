---
"atomaut": patch
---

A transcript line that is not JSON no longer loses a round's or review's outcome record. It is skipped, the record says how many were (`skippedLines`), and it says `lowerBound` when a skipped line could have held usage, which the outcomes figures then show as a floor. A transcript with no readable line, or with more than one cut line that are over a tenth of its lines, is still unreadable.
