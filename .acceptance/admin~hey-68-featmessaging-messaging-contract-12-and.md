HEY-68: the messaging contract is 1.2, so a voice provider can be written against it. It adds `capabilities.spoken` and `capabilities.duplex`, `interrupt`, a provider `identity` with `inbound.accept`, and stop, wake and sleep intents on `onIntent`, which never reach the liaison's queue. A spoken provider is sent text with no URL and no time stamp. Telegram declares none of it, and no file of its plugin changes outside its tests.

The block runs typecheck and lint, then the tests this change adds or edits. The four Acceptance criteria are proven by these:

- `1.2: a provider with no 1.2 member passes, each new check skipped with its reason` (`src/messaging/provider-contract.test.ts`).
- `1.2: spoken and interrupt are checked, ...`, `1.2: a provider that ignores spoken fails, ...` and `1.2: a provider whose interrupt does not stop a send fails` (same file).
- `HEY-68: intents reach onIntent and never the queue` (`src/messaging/listen.test.ts`).
- The Telegram plugin's tests, with the four new checks added to their lists of skipped checks; the last command shows nothing else in that plugin changed.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/provider-contract.test.ts src/messaging/listen.test.ts src/messaging/intent.test.ts src/messaging/spoken.test.ts src/messaging/inbound.test.ts src/messaging/core.test.ts src/messaging/reply.test.ts src/messaging/reply-cli.test.ts src/messaging/record.test.ts src/messaging/correct.test.ts src/messaging/ask-ceo.test.ts src/messaging/plugin.test.ts src/plugins/registry.test.ts src/plugins/built-in.test.ts src/plugins/cli.test.ts src/plugins/fakes/messaging.test.ts plugins/telegram/index.test.ts plugins/telegram/send.test.ts plugins/telegram/poll.test.ts
grep -n "whoever is in the room" docs/messaging.md
grep -n "version 1.2" docs/messaging.md
git diff --quiet origin/main -- plugins/telegram ':!plugins/telegram/*.test.ts'
```
