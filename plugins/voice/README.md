# voice

The messaging provider that is a voice: you say "hey Claude", ask, and hear the liaison's answer. It runs a microphone loop on the machine of the project, and no model: speech is
transcribed by a Whisper and synthesised by a Kokoro that already run on that machine. It is off unless `project.json` names it (or, on a ticket-only host, the `tickets.messaging` key of its host file).

## Turning it on

In `.atomaut/project.json`:

```json
"messaging": { "provider": "voice", "liveDelivery": ["liaison"] }
```

A ticket-only host (a host file with a `tickets` block and no project) has no `project.json`: it sets the same keys under `tickets.messaging` in its host file, and `atomaut plugin install voice` writes them there:

```json
"tickets": { "messaging": { "provider": "voice", "liveDelivery": ["liaison"] } }
```

On a project, `atomaut plugin install voice --replace` writes the key over a Telegram project: Telegram's files are dropped, and `summary`, `milestones` and `liveDelivery` stay. The way back names the files again:
`atomaut plugin install telegram --replace --set tokenFile=… --set chairmanFile=…`.

It takes no `tokenFile` and no `chairmanFile`, and there is nothing to pair. `liveDelivery` is recommended: without it, what you say while the liaison works waits until it is free.

It needs, on the same machine:

- `ffmpeg` on `PATH`, which records; with `ffplay` (it comes with `ffmpeg`) a reply is streamed, and without it `afplay` plays a temporary file;
- an OpenAI-compatible transcription server (Whisper), by default at `http://127.0.0.1:2022/v1`;
- an OpenAI-compatible speech server (Kokoro), by default at `http://127.0.0.1:8880/v1`;
- microphone permission for the program that runs the listener.

`atomaut doctor` says which of these is missing, by name. `atomaut messaging:listen` runs the listener, or, as a service on a Mac, `atomaut start listener` does (below).

The capture uses `avfoundation`, so listening works on macOS only.

## Running it on macOS as a service

`atomaut start listener` writes a launchd user agent, `io.github.atomaut.listener`, that runs `atomaut messaging:listen`, loads it, and starts it at every login. `atomaut plugin install voice` or `enable` starts it on a Mac when it turns messaging on, so run those with the Mac unlocked, to allow the microphone. It is not started by `atomaut onboard`: an always-on
microphone is switched on on purpose. The log is `~/.atomaut/logs/listener.log`. On Linux the command refuses, since there the `chairman-listen` host unit runs the listener.

- **It is restarted if it crashes**, ten seconds after, and **not if it refuses**: a setting it will not accept, a second listener already running, or no GitHub account declared. The log says why it ended, and it stays
  stopped until the next `atomaut start listener`.
- **It waits for Whisper and Kokoro** (`com.voicemode.whisper` and `com.voicemode.kokoro`), before it opens the microphone, and keeps waiting for as long as one is down: it asks every 2 s for the first minute and then every 30 s, and the log says once which server does not answer, and once that both answer again. It does not end, so whatever else the listener does goes on. It reads its settings when it starts, so restart it after you change `sttUrl`, `ttsUrl` or `speak`.
- **`atomaut stop listener`** is the hard mute: the agent is stopped and disabled, the microphone is closed, and it does not return at login until you run `atomaut start listener` again.
- **It shows that it is listening** twice. While `ffmpeg` records, macOS shows its orange microphone indicator in the menu bar. And each time the service starts (at login, after a crash or an update) and first hears the microphone, it plays the `Bottle` sound, the one that
  means listening and asleep until it hears "hey Claude". `"earcons": false` silences the sound, and not the indicator.

### The microphone grant

macOS gives the microphone to a program, not to a person, and **a program it has not granted is not refused: it is given silence** (every sample zero), so the listener would run, hear nothing and look well. Two programs are
involved, so there are two grants and two doctor rows:

| Row | Whose grant | Where it comes from |
| --- | --- | --- |
| `voice microphone` | the terminal app that runs `atomaut doctor` | doctor records 3 s itself |
| `voice listener microphone` | the `node` that runs the service | the running listener says so in `<state>/voice/microphone.json` |

Either fails with `only digital silence` and says where to turn it on: **System Settings › Privacy & Security › Microphone**. The listener checks for itself too: after 3 s of nothing but zeros it logs
`the microphone input :<device> gives digital silence: macOS has not granted the microphone to <node>, or that device sends no sound ...`, and tries the microphone again every 30 s, so a grant given in System Settings is picked up without a restart.
A device that sends no sound gives the same zeros: a Continuity iPhone microphone does, so when the grant is on, set `inputDevice` to the Mac's own (`atomaut plugin config voice inputDevice=default`, or its name as ffmpeg lists it).

The grant is given the first time, by a prompt, when the service starts with the Mac unlocked and you allow it. If no prompt came and `node` is not in the list, run `atomaut stop listener; atomaut start listener` with the
Mac unlocked.

A microphone that really is all zeros, such as a headset muted by its own switch, is told the same way, since nothing tells it from a missing grant: the log and the doctor row say so, and the listener hears again 30 s after it is unmuted.

**Which node holds it.** The service runs `node` itself, and for Homebrew the path that does not change with an upgrade, `/opt/homebrew/opt/node/bin/node` (`<prefix>/opt/node@22/bin/node` for a versioned formula), when that
file is there. Any other node, such as one from nvm, is run by the path it has, which holds its version: **each upgrade of that node is a new program to macOS, and the grant goes**. Install node with Homebrew, or expect
`voice listener microphone` to fail after an upgrade and grant it again. Whether macOS keeps the grant when Homebrew itself upgrades node is not known until it has been seen: `atomaut doctor` is what says when it did not.

## Talking to it

- **Wake:** say "hey Claude" ("Cloud", "Clod" and "Claud" are taken as "Claude"). What follows it in the same breath, up to 20 s, is your first message, and other talk in the room just
  before it is dropped. Asleep, what does not hold the wake phrase is transcribed on this machine, then discarded: it reaches no ledger, no log and no queue.
- **Pause:** a message ends when you are silent for `endSilenceMs` (1.5 s). A shorter pause, for thought in the middle of a sentence, does not cut the sentence: it reaches the liaison as one message.
  If yours still arrive in pieces, raise it (`atomaut plugin config voice endSilenceMs=2000`); lower it for quicker answers. A stop phrase also waits for this pause, asleep
  too, so "hey Claude", a pause for breath, then your question is one utterance that wakes it and sends the question.
- **Sleep:** say "goodbye Claude" or "bye Claude", or say nothing for `sleepAfterSeconds`.
- **Stop:** say "stop", "stop Claude" or "Claude stop", as the whole utterance. It kills the speech, drops what was queued and interrupts the liaison. A message the liaison received just before
  the stop becomes its next turn, so it may still answer what you said before. Then it goes back to sleep: what is said in the room after a stop is not sent on
  until you say "hey Claude" again.

A short sound says it woke, took your message, or went to sleep. It is left out while something else is playing. To hear that your message was taken in words instead of the
`Tink` sound, set `ack` to `spoken` (`atomaut plugin config voice ack=spoken`): it says "Got it.", "On it." or "One sec.", a different one each time, through Kokoro like a reply, and a stop or
talking over it cuts it. It is left out, as the sound is, while you are still talking or something else plays. `ack: "off"` acknowledges nothing; `earcons: false` does not silence a spoken one.
With `ack: "spoken"`, "hey Claude" on its own is answered in words too ("Yeah?", "I'm here." or "Go ahead."), so you know it is listening; said with a question, only the question is acknowledged.

`ack: "front"` answers what you said instead of acknowledging it. A small model (`claude` on the `PATH`, Haiku, no tools, no settings, nothing kept on disk) is kept warm beside the
listener and told each reply, so it follows the conversation. It answers in one spoken sentence about half a second after you stop ("Let me check what's running."), and says
whether the liaison is needed: a question or a request goes on to the liaison, whose answer is said after it; small talk ("thanks, that's all") is answered there and not passed on,
so it is not answered twice. It states no fact about the board. A front that is slow (over three seconds), gone or unreadable says nothing, the plain spoken phrase is said, and the
message goes to the liaison as it would without one. Everything said to the front is said while the listener is awake, as to the liaison; it never hears speech while asleep.

The liaison is told that each spoken message will be heard, so it answers short, without tables, paths or time stamps.

## Speakers and headphones

`duplex` is `half` by default: **while a sound plays, the microphone is ignored**, so the listener never hears itself on speakers. Voice stop during a reply does not work there: use your hotkey,
or the "Claude stop" Voice Control command. To stop by voice on speakers, use the voice helper (next section).

With headphones, set `"duplex": "full"`: it keeps listening at a raised threshold while a reply plays, and only a stop phrase does anything then. On speakers, `full` with `ffmpeg` would let it hear its own reply.

## Speakers: the voice helper

On speakers the listener hears its own replies, and only macOS's echo cancellation (`AVAudioEngine` voice processing) removes them. It removes only what **the same program plays**, so with `"capture": "helper"` a small signed app,
`VoiceHelper.app`, both records the microphone and plays every sound the plugin makes (replies and the short sounds). `ffmpeg`, `ffplay` and `afplay` are not used then. It is the plugin's one piece of native code, and it is optional: without it everything above is as it was.

**Build it, once, on the Mac that will use it** (it needs the Xcode command line tools, `xcode-select --install`):

```sh
sh plugins/voice/helper/build.sh
```

It compiles `plugins/voice/helper/VoiceHelper.swift`, signs it with the hardened runtime and the microphone entitlement, and installs it to `~/Library/Application Support/atomaut/VoiceHelper.app`, a path an `atomaut update` does not change.
It signs ad hoc, which needs no certificate; to use an Apple Development identity, run it with `VOICE_HELPER_SIGN_IDENTITY="Apple Development: Your Name (TEAMID)"`. On a Linux machine it refuses.

**Then turn it on** in the project's `messaging`: `"capture": "helper"`. With it, an absent `duplex` means `full` (an explicit `"duplex": "half"` is honoured), and `atomaut doctor` shows a `voice helper` row instead of the `ffmpeg`,
`voice microphone` and `voice player` rows.

**The one microphone grant.** The first time the listener starts, macOS asks to let **VoiceHelper** use the microphone; allow it. It is the only grant: the listener's `node` and your terminal need none. It is under
**System Settings › Privacy & Security › Microphone**, as `VoiceHelper`. If it was denied, the listener hears only silence, says so on its log naming `VoiceHelper.app`, and `atomaut doctor` fails `voice helper` and
`voice listener microphone` with where to turn it on. If it is granted and the listener still hears only silence, the log says so instead of blaming the grant, and names the input the helper
recorded from: choose the Mac's own microphone in System Settings › Sound › Input.

**When a rebuild asks for the grant again.** macOS ties the grant to the app's signature, and an ad-hoc signature changes with the source. So `build.sh` does nothing when the source, `Info.plist`, entitlements and identity are the same as the
installed app's, and an `atomaut update` never rebuilds it: **the grant stays until you change `plugins/voice/helper/`** (or the identity), and then you allow it once more. A running helper of the old build ends 60 s after the listener
stops: run `atomaut stop listener`, wait a minute, and `atomaut start listener`.

**What it does:**

- A reply is streamed to the helper as it arrives, and the helper's echo canceller takes that reply out of what the microphone hears. The listener still holds the raised threshold and a 300 ms tail over a playing sound, for what the canceller leaves.
- **Stop** works over a reply: say "stop", "stop Claude" or "Claude stop" and the playback stops at once, and the liaison is interrupted as before.
- **Barge-in:** talk over a reply for 300 ms and it stops while you are still talking. What you said is then heard as any utterance is: forwarded if the listener is awake, and acted on if it was a stop phrase. Barge-in cuts the speech and not the liaison:
  it sends no stop unless you said one. It works asleep too, and then only "hey Claude" or a stop phrase does anything.
- **Other apps' sound is not turned down while the helper listens, and the echo canceller does not remove it** (it removes only what the plugin plays). With `voiceprint` off, speech in a video or a song is heard as yours: awake it is sent to the liaison and keeps the listener awake, and over a reply it cuts it after 0.3 s.
  When media plays on the speakers, use "Only your voice" (`"voiceprint": "on"`). The listener log shows it happening, with a length and a level and never words: `voice: forwarded an utterance voiced for 0.9 s (-30 dBFS)` and `voice: talk over a playing sound for 300 ms cut it (-30 dBFS)`.
- The helper starts when the listener, or a reply from another process, first needs it, through `open`, and **opens the microphone only while a listener reads it**: `atomaut stop listener` is still the hard mute. It quits 60 s after its last connection.
- It talks over a Unix socket at `<state>/voice/helper.sock`, readable by you alone. Its path must be under 104 bytes (macOS's limit), which a long state directory can break: the plugin then says so by name.
- **It records from the system's default input** (System Settings › Sound › Input), not from `inputDevice`: macOS voice processing always uses the default input, and the helper cannot choose another.
  Helpers before protocol 3 recorded only silence on some Macs, because voice processing hands over 9 identical channels that the conversion to mono turned into zeros; rebuild an older one.
- A helper built from another checkout (another protocol number) is refused by name, with "rebuild it".

## Only your voice

With `"voiceprint": "on"`, the listener hears only your voice. A video, a TikTok or someone else in the room cannot wake it, send a message, stop a reply or talk over one.

1. Stop the listener, so its replies are not recorded: `atomaut stop listener`.
2. Run `atomaut voice:enrol --device "MacBook Pro Microphone"` (or `atomaut voice:enrol --helper` when `capture` is `"helper"`, so it hears you as the listener does) and read the lines it shows, for about a minute. It downloads the voice model once (27 MB), and keeps only your voiceprint, never the recording. The voiceprint is kept in `voice/` of the host's state directory (its `stateDir`, else `~/.local/state/atomaut`); `--state-dir <dir>` names another.
3. Set `"voiceprint": "on"` in `messaging`, and start the listener again.

Each utterance is compared with your voiceprint on this machine. Your own voice scores about 0.5 to 0.9 and other voices under about 0.25, so anything under `voiceprintThreshold` (0.35) is ignored, and the listener log says so with its score. With a voiceprint on, talking over a reply cuts it after 0.7 seconds, not 0.3: that is how long it takes to tell a voice. It needs the optional dependency `sherpa-onnx-node`. It also keeps out what other apps play, which the helper does not turn down.


All are keys of `messaging`.

| Key | Default | What it is |
| --- | --- | --- |
| `sttUrl` | `http://127.0.0.1:2022/v1` | the transcription server |
| `ttsUrl` | `http://127.0.0.1:8880/v1` | the speech server |
| `voice` | `af_heart` | a Kokoro voice |
| `inputDevice` | `default` | the `avfoundation` audio device, by name or index (`ffmpeg -f avfoundation -list_devices true -i ""` lists them); `default` is the input System Settings › Sound picks. An index is the order avfoundation finds devices in, so `0` can be a Continuity iPhone microphone, which sends no sound. Not used with `capture: "helper"`, which records from the system's default input |
| `capture` | `ffmpeg` | `ffmpeg` (ffmpeg records, ffplay or afplay speak) or `helper` (the signed `VoiceHelper.app` does both, with echo cancellation: see "Speakers: the voice helper") |
| `wakePhrases` | `["hey claude"]` | what wakes it, anywhere in an utterance while asleep |
| `stopPhrases` | `["stop", "stop claude", "claude stop", "stop talking", "stop it", "be quiet", "quiet", "shush", "hold on", "enough"]` | what stops it, as a whole utterance, with only filler words ("okay", "Claude", "please", "no", "wait") around it |
| `sleepAfterSeconds` | `120` | the quiet after which it sleeps |
| `ack` | `earcon` | how a message it took is acknowledged: `earcon` (the `Tink` sound, as `earcons` allows), `spoken` (a short phrase) or `off` |
| `endSilenceMs` | `1500` | the pause, in milliseconds (30 to under 30000), that ends what you are saying |
| `duplex` | `half`, and `full` with `capture: "helper"` | `half` or `full` |
| `earcons` | `true` | the short sounds |
| `speak` | `true` | `false` writes replies to the log instead of saying them |

`sttUrl` and `ttsUrl` must be on `127.0.0.1`, `::1` or `localhost`, and a redirect from either is refused, so recorded speech does not leave the machine.

## What is kept

- **Asleep:** only utterances of up to 20 s are transcribed, to hear the wake phrase anywhere in them. Only what follows the wake phrase is kept; everything else, and any utterance with no wake phrase, is dropped: no ledger line, no log, no queue.
- **Awake:** what you say goes where every message goes. The ledger holds its length and SHA-256, never the words.
- **Audio** stays in memory. The one sound file ever written is a reply played by `afplay`: it is readable by you alone and removed after playing. With the voice helper no sound file is written at all: a reply goes to the helper over its socket as it arrives.
- `<state>/voice/` holds the speech queue, which every process shares, so two replies never overlap: numbers and pids, no text. It also holds `microphone.json`, which says whether the listener hears or only gets silence, with the program and its pid, for `atomaut doctor`: no audio and no words.

Whoever is in the room can speak to it. The liaison is told that nobody verified who spoke, and nothing said can approve anything.

## Moving over from Voice Control and Shortcuts

The order to switch a Mac in, with a check and a way back for each step, is in [`docs/guide/voice-cut-over.md`](../../docs/guide/voice-cut-over.md): ship the plugin alongside, disabled; run it for a week with `speak: false`; turn on speech; remove the Shortcuts last.
