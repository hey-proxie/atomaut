A spoken reply is held only to the row-number rule, so the liaison can say "fifteen tickets" or "once it's approved" aloud without being refused and rewriting in silence.

What happened (2026-12-17, the owner's work board, liaison transcript 09:52 to 10:00): `chairman:reply` refused five spoken replies, for "fifteen" and "two" (counts in words), "approved" (a state word, said of an Auth0 login, not a pull request) and once for length. Every refusal meant a rewrite while the person heard nothing. One answer took 41 s to its first word. None of the figures had a placeholder: they were Linear ticket counts.

The acceptance criteria, and the test that proves each:

- A spoken reply with a count, a number in words and a state word is sent as written. The same text as a written reply is still refused for each of the four, and a spoken `#12` is still refused as a row number outside a placeholder: `may say a count, a number in words and a state word in its own words ...` (`src/messaging/reply.test.ts`, HEY-68 block).
- Everything else about spoken and written replies is unchanged: the rest of `src/messaging/` (1,234 tests).

Mutation: applying `FREE_TEXT_RULES` to spoken replies again turns the new test red at the spoken `outcome`. Dropping the `#N` rule from `SPOKEN_FREE_TEXT_RULES` turns its last assertion red.

Consumer declaration: none; `prepareReply`'s signature is unchanged.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/
```
