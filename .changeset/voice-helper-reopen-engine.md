---
"agent-org": patch
---

The voice helper opens the microphone again when a new capture finds its engine stopped under the ones before, and after an audio hardware change (AVAudioEngineConfigurationChange) while anybody records. Before, the capture flag stayed set over a stopped engine, so the open streams carried no audio and no new client could start it.
