---
"agent-org": minor
---

Voice: `messaging.voiceprint: "on"` hears only the enrolled voice. Each utterance's speaker embedding (WeSpeaker ResNet34, run on the machine by sherpa-onnx, a new optional dependency) is compared with the voiceprint `agent-org voice:enrol` made once, and one under `messaging.voiceprintThreshold` (default 0.35) is dropped unheard: another voice, such as a video or someone in the room, cannot wake the listener, reach the liaison, stop a reply or cut one. Talking over a reply cuts it after 700 ms with a voiceprint on, not 300 ms, so the voice can be told. The default is off, and nothing changes unless it is set.
