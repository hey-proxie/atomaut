---
"agent-org": minor
---

HEY-72: the voice plugin has an optional helper for speakers. `messaging.capture: "helper"` makes `VoiceHelper.app`, a small signed Swift app built on the Mac by `plugins/voice/helper/build.sh`, record the microphone and play every reply and sound, so that `AVAudioEngine` voice processing removes the plugin's own speech from what it hears. With it, an absent `duplex` is `full`, a stop phrase over a reply stops it, and talking over a reply for 300 ms stops it too (barge-in) without interrupting the liaison. The microphone grant is one entry, `VoiceHelper`. `capture: "ffmpeg"`, the default, is unchanged.
