---
"agent-org": minor
---

A voice can be the messaging provider (HEY-70): say "hey Claude", ask, and hear the liaison's answer, with speech handled by a Whisper and a Kokoro on the same machine. It is off unless `project.json` has `"messaging": { "provider": "voice" }`; `plugins/voice/README.md` says what it needs. It listens on macOS only. On speakers the microphone is ignored while a reply plays; with headphones, `"duplex": "full"` lets "stop" cut a reply. A provider now brings its own keys under `messaging` and needs `tokenFile` or `chairmanFile` only if its manifest declares them; Telegram's keys are unchanged. Changing the messaging provider with `agent-org plugin` now keeps `summary`, `milestones` and `liveDelivery`, which are core's and not the outgoing provider's.
