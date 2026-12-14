HEY-79: `prompt:session` asks the usage allowance before it types into a seat. An order to a seat that is out of allowance, or sent during the account's pause, is queued on both typed paths (an idle seat, and the busy liaison's live path) and nothing is typed.

The block runs typecheck and lint, then `converse.test.ts`, whose HEY-79 case drives the real `promptOrQueue` over a recorded account pause for an idle and a live liaison, and `crash-recover.test.ts`, then shows the documentation line. `prompt-session-allowance.test.ts`, `allowance-refusal.test.ts`, `prompt-session-live.test.ts` and `seat-drain.test.ts` reach the tool's token readers through their imports, so this job cannot run them: CI's test job does, with the whole suite.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/converse.test.ts src/crash-recover.test.ts
grep -n "typed into by neither path" docs/messaging.md
```

Mutation: with `?? allowance(label)` taken out of `typingRefusal` in `src/prompt-session.ts`, `HEY-79: during the account's Claude pause a message for the liaison is queued and not typed, whether it is idle or live` fails, as does `an order to an idle seat that is out of allowance is queued with the reason, and nothing is typed`.
