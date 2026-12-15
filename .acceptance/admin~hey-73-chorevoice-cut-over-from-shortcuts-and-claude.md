HEY-73: the liaison is told, with each spoken message, that its reply will be heard, and a cut-over guide walks a Mac from Voice Control and Shortcuts to the voice plugin.

The acceptance criteria, and the test that proves each:

- When the liaison replies to a spoken message, its order tells it to answer for the ear (short, no tables, paths or time stamps): `with spoken, the order holds every line of the addendum, between the origin lines and Received:, and the words stay last` and `the addendum asks for short answers with no tables, paths or time stamps` (`src/messaging/spoken-persona.test.ts`). The listener passes the provider's `spoken` capability: `it hands converse the provider's spoken capability` (same file). A message without it, and a button, are unchanged: `without spoken, the order holds none of the lines and is what provenanceText wrote before`, `a button's order carries none of the lines, even from a converse with spoken`.
- Given the cut-over guide, each step says how to check it and how to go back: `each step has a Check paragraph and a Go back paragraph` and `it has four steps, numbered from 1, in the ticket's order` (`plugins/voice/cut-over-guide.test.ts`).

The steps on the person's Mac (the parallel week, removing the Shortcuts, Voice Control commands and `claude-voice`) are the After-merge lines and are not run here.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/spoken-persona.test.ts plugins/voice/cut-over-guide.test.ts src/messaging/listen.test.ts src/messaging/converse.test.ts
test "$(grep -c '^## Step ' docs/guide/voice-cut-over.md)" = 4
grep -q '^## Step 1: Ship the plugin alongside, disabled' docs/guide/voice-cut-over.md
grep -q '^## Step 2: Run both for a week' docs/guide/voice-cut-over.md
grep -q '^## Step 3: Turn on speech' docs/guide/voice-cut-over.md
grep -q '^## Step 4: Remove the Shortcuts, last' docs/guide/voice-cut-over.md
```
