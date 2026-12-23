---
"atomaut": patch
---

The voice listener no longer ends when Whisper or Kokoro does not answer for 60 s, which had its service started again every minute. It keeps waiting with the microphone closed, asking every 30 s after the first minute, says once which server does not answer and once that both answer again, and the rest of the listener keeps running (HEY-296).
