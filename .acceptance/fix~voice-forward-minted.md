A spoken message the voice front passes on reaches the liaison again.

What happened (2026-12-17, the owner's MacBook, `ack: "front"`): after #2417, every message the front acknowledged and passed on was refused with "only a value minted by createInbound for this chairman may write to a row" (`messaging:listen: update ... could not be answered`), and the person heard "Could not reach GitHub to record that". #2417 forwarded `{ ...accepted, text }`, a copy, and `isAccepted` takes only the value `createInbound` minted. Its test stubbed `accept` with a plain object, so it never met that check.

The acceptance criteria, and the test that proves each:

- The front's pass forwards the very value the inbound minted, with the person's words as said: `ack front: the message the front passes on reaches the liaison as the very value the inbound minted, unchanged ...` (`plugins/voice/index.test.ts`). Its `accept` mints a fresh frozen value and the test asserts identity. With the old `listen.ts` it fails (checked: 1 of 18 failed).
- `listen.test.ts`: the front's sentence is said first, and the liaison gets the words unchanged.

What is given up: the liaison is no longer told what the front already said, so it may send its own holding line again. A follow-up tells it through the order's spoken addendum, where the chairman check does not apply.

Consumer declaration: none.

Acceptance:
```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp npx -y pnpm@10.34.5 -s exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/index.test.ts plugins/voice/listen.test.ts
```
