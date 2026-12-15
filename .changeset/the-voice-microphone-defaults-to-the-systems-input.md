---
"agent-org": patch
---

The voice plugin's `inputDevice` defaults to `default`, avfoundation's name for the input System Settings › Sound picks, where it was device `0`. avfoundation numbers devices in the order it finds them, so `0` could be a Continuity iPhone microphone, which sends exact zeros: the listener then reopened the microphone every 30 s and blamed the microphone grant. The listener's log line and doctor's `voice microphone` row now name the device that gave the zeros and say that a device sending no sound gives them too, with the setting that picks another. An `inputDevice` that is set is used as before.
