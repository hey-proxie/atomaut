# Moving to the voice plugin from Shortcuts and Voice Control

[Back to the README](../../README.md). The plugin itself is described in [`plugins/voice/README.md`](../../plugins/voice/README.md); its place among the messaging providers is in [Messaging](../messaging.md).

This guide moves a Mac from today's voice setup to the voice plugin, in four steps. **The steps run on your Mac and are yours to run**: nothing in this repository changes your Shortcuts, your Voice Control commands or `~/.local/bin/claude-voice`. Each step says how to check it worked and how to go back, and each step is safe to stop at for as long as you like.

| Today | Replaced by |
| --- | --- |
| Voice Control's "Hey Claude" and "Claude stop" | the plugin's wake and stop phrases. "Claude stop" in Voice Control stays as the backstop until stopping by voice over a reply works on your speakers. |
| Shortcuts that run `~/.local/bin/claude-voice`, which types into a pane with herdr `send-text` | the plugin's listener, `atomaut messaging:listen` with `provider: voice`. `claude-voice` shrinks to a wrapper that only interrupts the liaison, and then goes. |
| VoiceMode's `converse` loop | the plugin, for always-on chat. The VoiceMode plugin stays installed for one-off "speak this", and its Whisper and Kokoro services stay: the plugin shares them. |

**The liaison answers for the ear.** The plugin tells the liaison, with each spoken message, that its reply will be heard and not read: short, with no tables, paths, file names or time stamps. You do not edit the liaison's brief for this.

## Step 1: Ship the plugin alongside, disabled

Install the release that holds the voice listener and the voice helper, and change nothing else. The plugin is off unless `project.json` names it, so nothing listens yet.

- Run `atomaut update`.
- Leave the `messaging` key of `.agent-org/project.json` as it is.
- Keep the VoiceMode plugin and its two services, Whisper (`com.voicemode.whisper`) and Kokoro (`com.voicemode.kokoro`). The listener waits for them.

**Check:** `atomaut` with no arguments lists `messaging:listen` and `interrupt:session`. `atomaut status listener` says the service is not registered (it exits 3). `atomaut doctor` shows the rows `voice Whisper` and `voice Kokoro` passing, and no row failing that was not failing before.

**Go back:** nothing to undo, since nothing new runs.

## Step 2: Run both for a week, with earcons only and replies not spoken

Turn the plugin on with its replies written to the log and not spoken, and leave the old setup running beside it.

- Turn it on with `atomaut plugin install voice --replace --set speak=false`. It writes `"messaging": { "provider": "voice", "enabled": true, "speak": false }` into `.agent-org/project.json`, with `speak` as the boolean `false`, and keeps the `liveDelivery`, `summary` and `milestones` the project had. `--replace` is only needed when `messaging` already names another provider. If the project used Telegram, it drops Telegram's files, and `project.json.bak` holds the file as it was.
- Add `"liveDelivery": ["liaison"]` to `messaging` if it is not there: without it, what you say while the liaison works waits until the liaison is free.
- Do the step above with the Mac unlocked: on a Mac, `atomaut plugin install voice` starts the listener when it turns messaging on, so allow the microphone prompt. If messaging was on already, run `atomaut start listener`. `atomaut stop listener` is still the mute, and after editing the settings file by hand run `atomaut start listener`.
- Leave the Shortcuts, Voice Control and `claude-voice` as they are.

**"Hey Claude" now reaches the liaison twice in this step, once by each path.** The plugin's copy is answered in the log and not aloud, and the old path answers as it always did. That is what the week compares: whether the plugin heard what you said, and whether the liaison's reply to it would have been fit to hear. With `speak: false` the listener does not wait for Kokoro, so this step works even when Kokoro is down.

**Check:** `atomaut doctor` passes `voice microphone` and `voice listener microphone`. The `Bottle` sound played once when the listener started. After you say "hey Claude" and a question, `~/.atomaut/logs/listener.log` shows the liaison's reply to it.

**Go back:** run `atomaut stop listener`, which closes the microphone and keeps the listener from returning at login. Then put the earlier provider back with the way back in [`plugins/voice/README.md`](../../plugins/voice/README.md) ("Turning it on"), or, if the project had none, run `atomaut plugin uninstall voice`. `project.json.bak` is the file as it was.

## Step 3: Turn on speech

When a week of replies in the log reads well, let it speak.

- Remove `speak` from `messaging` in `project.json` (or set it `true`), then run `atomaut stop listener` and `atomaut start listener`.
- On the laptop's speakers, `duplex` is `half` by default: the microphone is ignored while a reply plays, and stopping by voice during a reply does not work there. **Keep "Claude stop" in Voice Control as the stop path.**
- Optional: build the voice helper with `sh plugins/voice/helper/build.sh` and set `"capture": "helper"`. After that, stop and barge-in work over a reply, and Step 4 can drop "Claude stop". The README's "Speakers: the voice helper" has the build and its checks.
- If a sentence reaches the liaison in pieces when you pause mid-sentence, raise `endSilenceMs` (1500 ms by default): `atomaut plugin config voice endSilenceMs=2000`, then restart the listener. Each piece is a turn of its own, so the liaison answers half a question.
- If the sounds are a bother, set `earcons` to `false`, and `ack` to `spoken` to still hear that a message was taken ("Got it.", "On it.", "One sec."): `atomaut plugin config voice earcons=false ack=spoken`.
- Stop using VoiceMode's `converse` loop for chat. Keep the VoiceMode plugin for one-off "speak this".

**Check:** say "hey Claude" and a question, and hear a short answer with no path, table or time read out. Say "Claude stop" during a reply, and it stops.

**Go back:** set `"speak": false` again (or run `atomaut plugin config voice speak=false`), then run `atomaut stop listener` and `atomaut start listener`. Replies are written to the log again and nothing is spoken.

## Step 4: Remove the Shortcuts, last

Only now take the old path away. Each removal below keeps a copy, so each can be undone.

- Export each Shortcut that calls `claude-voice` to a file (Share › Export File), then delete it.
- In Voice Control, write down each custom command that calls a Shortcut or `claude-voice`, then delete the "Hey Claude" command. **Keep "Claude stop"** until stopping by voice over a reply works on your speakers, which needs the voice helper and Step 3's check.
- Replace `~/.local/bin/claude-voice` with a two-line script, for any hotkey still bound to it: `#!/bin/sh`, then `exec atomaut interrupt:session liaison`. Keep the old file as `claude-voice.bak`. Delete both once no hotkey or command calls them.

**Check:** `atomaut doctor` is clean. "Hey Claude" is answered once, not twice. With the liaison working, `claude-voice` prints `interrupt:session liaison: interrupted` (with it idle, `interrupt:session liaison: not-working`).

**Go back:** import the exported Shortcuts, add the Voice Control commands back from your notes, and move `claude-voice.bak` back over `claude-voice`. Then run `atomaut stop listener` so "hey Claude" is not answered twice.

## On a ticket-only host

A ticket-only host is a host file with a `tickets` block, no `primary` and no projects. It has no project, so it has no `project.json`, no roster and no `work-tick`: [Steps 1 to 4](#step-1-ship-the-plugin-alongside-disabled) name `project.json` and apply to a host with a project. On a ticket-only host their order and their checks hold, with the changes below. The Shortcuts and Voice Control parts of Steps 1, 2 and 4 are the same on any host, because they are on your Mac.

**Where messaging is set.** It is the `tickets.messaging` key of the host file (`$ATOMAUT_HOST`), where a project's is `messaging` in `project.json`. `atomaut plugin install voice` writes it, with `host.json.bak` beside the file, and `atomaut plugin config voice speak=false` and the rest of Step 2's and Step 3's settings change it the same way. Add `"liveDelivery": ["liaison"]` to it, as Step 2 says: without it, what you say while the liaison works waits until the liaison is free. The key looks like this:

```json
"tickets": { "messaging": { "provider": "voice", "enabled": true, "liveDelivery": ["liaison"] } }
```

**How the seat starts.** There is no tick to start the liaison, so the board does. About once a minute, the board reads `tickets.messaging` from the host file. When messaging is on and there is no `liaison` in the host's herdr session (`tickets.herdrSession`, which is `tickets` unless you set it), it opens a workspace labelled `liaison` there and starts Claude in it with the board's tools. If the seat dies, the next minute's sweep closes what is left of it and starts it again. When messaging is off, or `atomaut plugin disable voice` has switched it off, the next sweep closes the seat, even while it is working, because nobody is listening for its reply. The board does not start a seat on a host with a project. The seat's brief and roster ship with the tool, so there is nothing to write and nothing to edit. Its board tools are the ones `atomaut mcp` serves, run from the installed `atomaut`, which is how it answers "what is the board doing". `tickets.herdrSession` is read when the board and the listener start, so after changing it restart the board and run `atomaut stop listener` and `atomaut start listener`.

**The seat's model, and the liaison as your assistant.** `tickets.liaison` sets how the seat starts, the next time it starts. `"model"` and `"effort"` replace Sonnet at medium effort, for example `{ "model": "haiku", "effort": "low" }` for faster but weaker answers. `"assistant": true` makes the liaison your assistant on the machine, not only the board's link: it starts with `--chrome`, so it can use your Chrome through Claude in Chrome, and it reads [`assistant.md`](../../src/ticket-mode/liaison/assistant.md), which lets it open apps and pages, run commands and work with your files when you ask. It still never pushes or merges, never reads out a secret, and never speaks to anyone but you, and it asks before anything that cannot be undone or reaches beyond the machine. Claude in Chrome needs the extension installed and signed in to the same account.

**No GitHub account to declare.** On a host with a project the listener refuses to start without a declared GitHub account (`GH_CONFIG_DIR`), because it writes the answers to requests on their rows (#1967). A ticket-only host has no rows, so its listener writes nothing to GitHub, and `atomaut start listener` needs no `GH_CONFIG_DIR`, as the host's other services do not. If a write ever reached it, it would be refused and never made as whoever `gh` last logged in as.

**How to check it.**

- `herdr --session <tickets.herdrSession> agent list` lists the `liaison` within a minute of `atomaut plugin install voice`, with the board running.
- The board's log has a `liaison: started` line (and `liaison: started again` after a restart of the seat). The `board_log` tool of `atomaut mcp` reads it.
- Run `atomaut start listener`, say "hey Claude" and a question such as "what is the board doing", and hear the answer. `~/.atomaut/logs/listener.log` shows the question forwarded to the liaison and its reply.
- With the liaison working, `atomaut interrupt:session liaison` prints `interrupt:session liaison: interrupted`. The plugin's stop phrase runs the same command.

**How to go back.** Run `atomaut plugin disable voice` and `atomaut stop listener`. The board closes the `liaison` workspace on its next sweep, within a minute. `atomaut plugin uninstall voice` removes the key.
