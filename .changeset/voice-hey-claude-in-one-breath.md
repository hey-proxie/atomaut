---
"agent-org": minor
---

Voice: "hey Claude" and a question said in one breath now wake the listener and send the question. Asleep, an utterance up to 20 s is transcribed on this machine (it was 2.5 s) and acted on only if it holds the wake phrase, anywhere in it, so other talk in the room just before "hey Claude" no longer hides it; what follows the wake phrase is the message, and everything else is discarded as before. The pause that ends an utterance is `endSilenceMs` asleep too. With `ack: "spoken"`, "hey Claude" on its own is answered in words ("Yeah?", "I'm here.", "Go ahead.") instead of the wake sound, and a question said with it gets only the acknowledgement.
