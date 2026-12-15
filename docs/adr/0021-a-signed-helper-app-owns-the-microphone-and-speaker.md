# A signed helper app owns the voice plugin's microphone and speaker on macOS

On speakers the voice plugin hears its own replies, and only `AVAudioEngine` voice processing can remove that echo. It removes only what the same engine plays. So, with `messaging.capture: "helper"`, a small signed Swift app, `VoiceHelper.app`, records and plays every sound the plugin makes. Every process reaches it through one Unix socket, and the listener starts it through LaunchServices (`open`) rather than spawning it, so macOS charges the microphone to the app's one stable grant and not to node.

## Considered options

- **ffmpeg capture with a software echo canceller (e.g. WebRTC AEC in node).** Rejected: it would need a native addon or a WASM build, plus the playback reference fed in by hand from several processes. That is more native code than the helper, and less reliable.
- **A helper that only records, writing PCM to stdout of a node child.** Rejected: voice processing would have no reference for replies played by `afplay`, and a spawned child is charged to node's microphone grant.
- **A launchd service for the helper.** Rejected: starting it on demand and recording only while a listener reads keeps `agent-org stop listener` as the one hard mute, and leaves `service.ts` alone.

## Consequences

- The plugin has one piece of native code, built on the person's Mac by `plugins/voice/helper/build.sh`. A change to its source, under ad-hoc signing, asks for the microphone grant again.
- The `ffmpeg`, `ffplay` and `afplay` paths stay as the default, for headphones and Linux.

## Paths

- `plugins/voice/helper/`
