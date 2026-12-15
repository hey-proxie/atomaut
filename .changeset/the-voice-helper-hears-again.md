---
"agent-org": patch
---

The voice helper (`capture: "helper"`) records sound again instead of exact zeros. With voice processing on, macOS hands over 9 identical channels. Converting them to mono gave silence, so the helper now takes the first channel. The helper no longer tries to record from `inputDevice`: setting a device on the voice-processing unit stopped the engine from starting. It records from the system's default input (System Settings › Sound › Input) and names that input when it hears only silence. The helper's protocol is 3, so an installed helper must be rebuilt with `sh plugins/voice/helper/build.sh`; an ad-hoc signed rebuild asks for the microphone grant once more.
