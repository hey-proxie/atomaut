With `messaging.turnModel: "on"`, the listener asks Smart Turn v3 whether a pause ends the person's turn, from the sound of what they said, instead of guessing from its last word.

What happened (2026-12-17, the owner's MacBook): the quick end ended turns mid-thought. "What we may need to look at is if you" and "copy the command onto my" were each sent as a whole message, because a pause after a word that is not in TRAILING_WORDS reads as finished. The owner chose the off-the-shelf model over more word rules.

The acceptance criteria, and the test that proves each:

- `whisperFeatures` equals transformers 5.3.0's `WhisperFeatureExtractor(chunk_length=8)` (normalised, as Smart Turn's reference calls it) at twelve points of a fixed signal, and hears only the last 8 seconds: `the features are Whisper's ...`, `only the last 8 seconds are heard ...` (`plugins/voice/turn-model.test.ts`). Checked locally against the extractor on six spoken clips: largest difference 1.3e-5 over all 64,000 values.
- The model is downloaded once to the state folder, kept only if its SHA-256 is the pin, loaded once, and its probability read against 0.5. Without onnxruntime-node, or with a download that is not the pin, the reason is logged once and every answer is null: the `lazyFinishedTurn` tests (`plugins/voice/turn-model.test.ts`).
- A finished turn ends `TURN_CHECK_MS` after the person stops, long before `endSilenceMs`, without a quick-end transcript. An unfinished one waits for `endSilenceMs` even when its words end in a full stop. A model with no answer leaves the quick end to decide. The model is asked once a pause, and again when the person speaks into it: `plugins/voice/listen-turn.test.ts`.
- `turnModel` defaults to `off`, is declared in the manifest, and anything but `off`/`on` is refused by name: `plugins/voice/settings.test.ts`.

Mutation: removing the floor 8 below the loudest, the normalisation, the reflect padding, or the Slaney filter normalisation each fails `the features are Whisper's`.

Consumer declaration: none outside the voice plugin. `onnxruntime-node` is an optional dependency, required only when `turnModel` is on.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/turn-model.test.ts plugins/voice/listen-turn.test.ts plugins/voice/listen.test.ts plugins/voice/settings.test.ts
```
