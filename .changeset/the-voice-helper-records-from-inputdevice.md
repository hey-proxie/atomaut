---
"agent-org": patch
---

The voice helper (`capture: "helper"`) records from the `inputDevice` setting, read as ffmpeg reads it (`default`, an index, or the start of a device's name), where it let voice processing pick its own input. On a Mac that lists a Continuity iPhone microphone first, it recorded only silence although macOS had granted it the microphone. When a helper that is granted the microphone records only silence, the listener's log now names the input it recorded from and no longer blames the grant. The helper's protocol is 2, so an installed helper must be rebuilt with `sh plugins/voice/helper/build.sh`; an ad-hoc signed rebuild asks for the microphone grant once more.
