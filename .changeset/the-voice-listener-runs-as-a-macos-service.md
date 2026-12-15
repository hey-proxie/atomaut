---
"agent-org": minor
---

HEY-71: `agent-org start listener` runs the voice listener (`messaging:listen`) as a launchd user agent on macOS, from Homebrew's stable node path, restarted after a crash and not after a refusal (`AGENT_ORG_REFUSED_EXIT=0` makes a refusal exit 0 under launchd only). `agent-org stop listener` is the hard mute. The voice plugin waits up to 60 s for Whisper and Kokoro before it opens the microphone, notices when macOS gives it digital silence in place of the microphone, and says so in `agent-org doctor`: `voice microphone` now records 3 s and fails on nothing but zeros, and the new `voice listener microphone` row reads what the running listener says about its own grant.
