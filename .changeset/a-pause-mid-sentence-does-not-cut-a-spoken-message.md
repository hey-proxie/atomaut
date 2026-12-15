---
"agent-org": patch
---

The voice listener ends an utterance after 1.5 s of silence, where it was 0.7 s, and the pause is a voice setting, `endSilenceMs` (`agent-org plugin config voice endSilenceMs=2000`). At 0.7 s a pause for thought in the middle of a sentence cut it, so one question reached the liaison as several messages, each answered on its own. Asleep the pause stays 0.7 s, so "hey Claude", a pause and a question still wake it and send the question. Awake, a stop phrase also waits for the pause, so it acts about 0.8 s later than before.
