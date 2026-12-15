---
"agent-org": minor
---

Voice ends a finished sentence sooner. After a short pause (`quickEndMs`, 600 ms by default), the listener transcribes what was said so far; if it reads as a finished sentence (it ends with a full stop, question or exclamation mark, and not on a word people trail off on such as "and" or "um"), it is sent at once instead of after the full `endSilenceMs`. A sentence that trails off still waits, so you can pause to think. The early transcript is kept, so nothing is transcribed twice. `quickEndMs: 0` turns it off.
