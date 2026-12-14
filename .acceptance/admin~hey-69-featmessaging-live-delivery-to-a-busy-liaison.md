HEY-69: a chat message can be typed into a working liaison (`messaging.liveDelivery`, off by default), a message queued for it is delivered as soon as its seat is free, `interrupt:session liaison` sends it Escape, and a `stop` intent does that after stopping the provider's speech.

The block runs typecheck and lint, then the test files of what changed that need no token. `prompt-session-live.test.ts`, `seat-drain.test.ts` and `interrupt-session.test.ts` reach the tool's token readers through their imports, so this job cannot run them: CI's test job does, with the whole suite.

The three acceptance criteria, and the test that proves each in this block:

- Typed at once: `HEY-69: with live delivery on, a message for a working liaison is typed into its seat, ...` (`src/messaging/converse.test.ts`).
- Queued as before: `without it, \`live\` is false for both` (`src/messaging/converse.test.ts`); the seat-by-seat cases are in `src/prompt-session-live.test.ts`.
- Stop: `HEY-69: a stop interrupts the speech and then the seat, ...` (`src/messaging/intent.test.ts`) and `HEY-68: intents reach onIntent and never the queue` (`src/messaging/listen.test.ts`); that the seat is sent Escape is in `src/interrupt-session.test.ts`.

The last command shows the documentation the ticket asks for.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/converse.test.ts src/messaging/config.test.ts src/messaging/intent.test.ts src/messaging/listen.test.ts src/plugins/real-seams.test.ts
grep -n "liveDelivery\|interrupt:session\|What Escape cancels" docs/messaging.md
```
