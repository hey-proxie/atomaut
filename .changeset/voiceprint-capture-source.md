---
"agent-org": patch
---

The voice plugin's voiceprint now records which capture it was enrolled through (`ffmpeg` or `helper`), and a voiceprint kept before this counts as `ffmpeg`. When the listener hears through a different capture, it sets the voiceprint aside and logs one line saying to enrol again with `agent-org voice:enrol --helper`. Echo cancelling changes how a voice scores: the owner scored 0.11 on average through the helper against a print enrolled through ffmpeg, under the 0.35 threshold. So a mismatched print dropped the owner too, wake phrase included, and voice stopped answering.
