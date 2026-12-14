# voice

The messaging provider that is a voice: you say "hey Claude", ask, and hear the liaison's answer. It runs a microphone loop on the machine of the project, and no model: speech is
transcribed by a Whisper and synthesised by a Kokoro that already run on that machine. It is off unless `project.json` names it.

## Turning it on

In `.agent-org/project.json`:

```json
"messaging": { "provider": "voice", "liveDelivery": ["liaison"] }
```

`agent-org plugin install voice --replace` writes it over a Telegram project: Telegram's files are dropped, and `summary`, `milestones` and `liveDelivery` stay. The way back names the files again:
`agent-org plugin install telegram --replace --set tokenFile=… --set chairmanFile=…`. The Settings page cannot make that switch back, since it gives no files.

It takes no `tokenFile` and no `chairmanFile`, and there is nothing to pair. `liveDelivery` is recommended: without it, what you say while the liaison works waits until it is free.

It needs, on the same machine:

- `ffmpeg` on `PATH`, which records; with `ffplay` (it comes with `ffmpeg`) a reply is streamed, and without it `afplay` plays a temporary file;
- an OpenAI-compatible transcription server (Whisper), by default at `http://127.0.0.1:2022/v1`;
- an OpenAI-compatible speech server (Kokoro), by default at `http://127.0.0.1:8880/v1`;
- microphone permission for the program that runs the listener.

`agent-org doctor` says which of these is missing, by name. `agent-org messaging:listen` runs the listener.

The capture uses `avfoundation`, so listening works on macOS only.

## Talking to it

- **Wake:** start with "hey Claude" ("Cloud", "Clod" and "Claud" are taken as "Claude"). What follows in the same breath is your first message.
- **Sleep:** say "goodbye Claude" or "bye Claude", or say nothing for `sleepAfterSeconds`.
- **Stop:** say "stop", "stop Claude" or "Claude stop", as the whole utterance. It kills the speech, drops what was queued and interrupts the liaison. A message the liaison received just before
  the stop becomes its next turn, so it may still answer what you said before.

A short sound says it woke, took your message, or went to sleep. It is left out while something else is playing.

## Speakers and headphones

`duplex` is `half` by default: **while a sound plays, the microphone is ignored**, so the listener never hears itself on speakers. Voice stop during a reply does not work there: use your hotkey,
or the "Claude stop" Voice Control command.

With headphones, set `"duplex": "full"`: it keeps listening at a raised threshold while a reply plays, and only a stop phrase does anything then. On speakers, `full` would let it hear its own reply.

## Settings

All are keys of `messaging`.

| Key | Default | What it is |
| --- | --- | --- |
| `sttUrl` | `http://127.0.0.1:2022/v1` | the transcription server |
| `ttsUrl` | `http://127.0.0.1:8880/v1` | the speech server |
| `voice` | `af_heart` | a Kokoro voice |
| `inputDevice` | `0` | the `avfoundation` audio device (`ffmpeg -f avfoundation -list_devices true -i ""` lists them) |
| `wakePhrases` | `["hey claude"]` | what wakes it, at the start of an utterance |
| `stopPhrases` | `["stop", "stop claude", "claude stop"]` | what stops it, as a whole utterance |
| `sleepAfterSeconds` | `120` | the quiet after which it sleeps |
| `duplex` | `half` | `half` or `full` |
| `earcons` | `true` | the short sounds |
| `speak` | `true` | `false` writes replies to the log instead of saying them |

`sttUrl` and `ttsUrl` must be on `127.0.0.1`, `::1` or `localhost`, and a redirect from either is refused, so recorded speech does not leave the machine.

## What is kept

- **Asleep:** only utterances shorter than 2.5 s are transcribed, to hear the wake phrase. What was not the wake phrase is dropped: no ledger line, no log, no queue.
- **Awake:** what you say goes where every message goes. The ledger holds its length and SHA-256, never the words.
- **Audio** stays in memory. The one sound file ever written is a reply played by `afplay`: it is readable by you alone and removed after playing.
- `<state>/voice/` holds the speech queue, which every process shares, so two replies never overlap: numbers and pids, no text.

Whoever is in the room can speak to it. The liaison is told that nobody verified who spoke, and nothing said can approve anything.
