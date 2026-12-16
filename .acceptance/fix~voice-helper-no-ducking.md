## Acceptance

- `plugins/voice/helper/build.sh` builds VoiceHelper.app with `keepOtherAudioLoud` called right after voice processing is enabled.
- On a Mac with `capture: "helper"`, music or video playing while the listener runs stays at its normal volume (checked on the author's MacBook Pro, macOS 27.2).

Mutation: removing the `keepOtherAudioLoud(input)` call brings the ducking back; no unit test covers the Swift helper, which has no test seam for AVAudioEngine.

Consumer declaration: none; no interface changes.
