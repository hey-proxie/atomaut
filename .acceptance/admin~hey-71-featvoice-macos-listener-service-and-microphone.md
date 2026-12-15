HEY-71: `agent-org start listener` runs the voice listener as a launchd user agent on macOS, and the voice plugin names a missing microphone grant in doctor.

Every line is under test without a launchd, a Mac or a microphone: `launchctl` is a recording stand-in and every plist is written into a temporary HOME, `ffmpeg` is a fake child that writes frames, and doctor's `ffmpeg` answers with bytes.

The acceptance criteria, and the test that proves each:

- A launchd user agent runs the listener from a stable binary path: `the plist runs node itself, at Homebrew's stable path, on messaging:listen` and `stableNode: ...` (`src/install/listener-service.test.ts`).
- It is restarted if it crashes: `a crash is restarted after ten seconds, and a clean exit is not` (same file: `KeepAlive { SuccessfulExit = false }`, `ThrottleInterval 10`), and `a failure that is not a refusal exits 1 with or without the variable` (`src/messaging/listen-launchd-exit.test.ts`).
- It is not restarted in a loop after a refusal: `a listener already holding the lock is a refusal: exit 2, and exit 0 under launchd`, `a flag the command does not have ...`, `no GitHub account declared ...` and `a messaging config that is refused ...` (`src/messaging/listen-launchd-exit.test.ts`), with `a refusal exits 0 under the plist's variable` (`src/install/listener-service.test.ts`).
- No secret is in the environment: `the environment is the host file, the home, the gh account and PATH, and the refusal variable: no secret`.
- It starts after Whisper and Kokoro: `it waits until both answer, every 2 s, ...` and `a server still down after 60 s is an error that names it and is not a refusal` (`plugins/voice/servers-ready.test.ts`), `it opens no microphone until Whisper and Kokoro answer, and then it does` (`plugins/voice/index.test.ts`).
- Given a microphone that returns only digital silence, doctor fails and says which permission to grant: `a microphone that gives only digital silence fails, naming the grant of the program that runs doctor` and `a listener that hears only silence, and is still running, fails the doctor row naming its node and the grant` (`plugins/voice/checks.test.ts`).
- The listener sees silence for itself: `100 frames of nothing but zeros, 3 s, end the run, say which program lacks the grant, ...` and `99 frames of zeros and then a sound are not silence` (`plugins/voice/capture.test.ts`); it writes `microphone.json` (`it writes what the microphone does to microphone.json, for doctor`, `plugins/voice/index.test.ts`).
- A visible state and a hard mute: `the first time the listener hears the microphone it plays the sleep sound, Bottle, once` and `with earcons off ... plays nothing` (`plugins/voice/index.test.ts`); `start listener writes the plist, ... stop listener boots it out and disables it` (`src/install/listener-service.test.ts`); the README section below.
- The docs describe the permission and the mute: the README section "Running it on macOS as a service" (the block greps it).

Not checked here, and checked by nothing yet: that macOS gives the microphone to the node at `/opt/homebrew/opt/node/bin/node` (whether TCC follows the symlink), that avfoundation under launchd gives zeros and no prompt, and that the listener hears after a restart of the Mac. That is the ticket's after-merge check, on the person's Mac.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/install/listener-service.test.ts src/install/herdr-service.test.ts src/messaging/listen-launchd-exit.test.ts src/messaging/listen.test.ts src/ticket-mode/host-route.test.ts src/mcp/read-tools.test.ts plugins/voice
grep -q 'agent-org start listener' plugins/voice/README.md && grep -q 'Privacy & Security › Microphone' plugins/voice/README.md && grep -q 'agent-org stop listener' plugins/voice/README.md
```
