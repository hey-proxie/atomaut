HEY-69: a chat message can be typed into a working liaison (`messaging.liveDelivery`, off by default), a message queued for it is delivered as soon as its seat is free, `interrupt:session liaison` sends it Escape, and a `stop` intent does that after stopping the provider's speech.

The block runs typecheck and lint, then the test files of what changed. CI runs the whole suite. The three acceptance criteria are proven by these:

- Typed at once: `a working liaison with \`live\` is typed into at once: ...` (`src/prompt-session-live.test.ts`) and `HEY-69: with live delivery on, a message for a working liaison is typed into its seat, ...` (`src/messaging/converse.test.ts`).
- Queued as before: `a working seat that is not a live seat is queued as before, ...` (`src/prompt-session-live.test.ts`).
- Stop: `HEY-69: a stop interrupts the speech and then the seat, ...` (`src/messaging/intent.test.ts`), `a working liaison is sent exactly Escape, ...` (`src/interrupt-session.test.ts`) and `HEY-68: intents reach onIntent and never the queue` (`src/messaging/listen.test.ts`).

The last command shows the documentation the ticket asks for.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/prompt-session-live.test.ts src/seat-drain.test.ts src/interrupt-session.test.ts src/messaging/converse.test.ts src/messaging/config.test.ts src/messaging/intent.test.ts src/messaging/listen.test.ts src/plugins/real-seams.test.ts
grep -n "liveDelivery\|interrupt:session\|What Escape cancels" docs/messaging.md
```
