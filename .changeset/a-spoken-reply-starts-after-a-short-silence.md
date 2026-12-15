---
"agent-org": patch
---

A spoken reply streamed to ffplay or the voice helper now begins with 250 ms of silence. Kokoro's audio starts on the first phoneme, and the start of a sound can be lost while the output wakes (an ffplay opening its audio device, or the voice helper reconnecting its player under voice processing), so the first word of a reply was heard cut off. A reply played from a file by `afplay` is unchanged.
