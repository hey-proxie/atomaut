HEY-79: `prompt:session` asks the usage allowance before it types into a seat. An order to a seat that is out of allowance, or sent during the account's pause, is queued on both typed paths (an idle seat, and the busy liaison's live path) and nothing is typed.

The block runs typecheck and lint, then the test files of what changed, then shows the documentation line.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/prompt-session-allowance.test.ts src/wake/allowance-refusal.test.ts src/prompt-session-live.test.ts src/seat-drain.test.ts
grep -n "typed into by neither path" docs/messaging.md
```

Mutation: with `?? allowance(label)` taken out of `deliverOrQueue` in `src/prompt-session.ts`, `an order to an idle seat that is out of allowance is queued with the reason, and nothing is typed` fails.
