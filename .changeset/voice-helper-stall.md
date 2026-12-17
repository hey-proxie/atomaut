---
"agent-org": patch
---

The voice listener no longer goes deaf when the voice helper stops sending audio without closing its stream. If the helper sends nothing at all for 3 s, the listener ends the run and asks again a second later, saying so in the log. The helper now opens the microphone again when a new capture finds the engine stopped under it, and after an audio hardware change (AVAudioEngineConfigurationChange) while anybody records. Before this, a stopped engine kept its capture flag set, so the stream stayed open with no frames, and the listener waited until the helper was killed by hand.
