HEY-70: a new messaging provider, `voice` (`plugins/voice/`): a microphone loop over a local Whisper, and replies spoken by a local Kokoro. Core passes a provider's own `messaging` keys to it, requires `tokenFile` and `chairmanFile` only of a provider that declares them, and listens for a provider with an identity and no chairman file. Changing the messaging provider with `agent-org plugin` keeps `summary`, `milestones` and `liveDelivery`.

The block runs typecheck and lint, then the voice plugin's tests and the core tests of what changed. None of them needs a microphone, an endpoint or a token. `src/plugins/cli.test.ts`, which holds the provider-switch test, is left out of the block because the reviewer's job refuses it as needing a token; CI's test job runs the whole suite.

The acceptance criteria, and the test that proves each:

- Asleep, non-wake speech is neither forwarded nor stored: `asleep, speech that is not the wake phrase is neither forwarded nor stored, ...` (`plugins/voice/listen.test.ts`).
- "hey Claude", an alias included, wakes it and the next utterance is forwarded: `hey Claude, under an alias too, wakes it, ...` (`plugins/voice/listen.test.ts`), and through the real listener `HEY-70: a provider with an identity and no chairman file` (`src/messaging/listen.test.ts`).
- A stop phrase over a reply kills playback, clears the queue and interrupts the liaison: `a stop phrase over a playing reply ...` (`plugins/voice/listen.test.ts`), `an interrupt from another process kills the player ...` (`send.test.ts`).
- Time stamps and links are not read aloud: `a reply with time stamps and links is spoken with neither read aloud` (`send.test.ts`).
- Whisper or Kokoro down is named: `Whisper down is named, and Kokoro down is named, each alone` (`checks.test.ts`).
- Switching to `voice` keeps core's own messaging settings, and the CLI can switch back: `HEY-70: ... on a telegram project drops telegram's files and keeps core's own messaging settings` (`src/plugins/cli.test.ts`).
- The messaging contract's suite passes: `the provider passes the messaging contract's suite, ...` (`index.test.ts`).

Not checked here, and checked by nothing yet: the `ffmpeg` and `ffplay` arguments against the real programs, and the microphone on a Mac. That is the ticket's after-merge check.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice src/messaging/config.test.ts src/messaging/plugin.test.ts src/messaging/listen.test.ts src/plugins/health.test.ts
```
