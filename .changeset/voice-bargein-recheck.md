---
"agent-org": patch
---

voice: talking over a reply with a voiceprint on is checked again as you keep talking. Before, the first 700 ms was checked once, and if your own reply's leftover echo dragged it under the threshold you were taken for another voice until you stopped, so the reply was never cut. Now each failed check waits for another 700 ms of your voice and tries again.
