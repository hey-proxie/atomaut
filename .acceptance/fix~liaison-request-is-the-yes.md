# A write the person asked for is their yes

On 2026-12-17 the person said "So we'll cancel it" about PX-775. The liaison read the comment back and waited; it took "How are you getting on?", "Why is it taking so long?" and "Yes" before it posted, about three minutes. PX-797 went the same way.

- The assistant's start prompt now says a write the person asked for is already their yes; it asks first only for writes it proposes, reads out a message to someone else before sending it, and answers a spoken message with one written line. Push, merge and secrets stay barred: `an assistant seat is started told that a write the person asked for is their yes ...` (`src/ticket-mode/liaison/seat.test.ts`).
- The brief no longer asks for a second yes.

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts
```

## Keep going through a list, and the supplied-words exception

- The start prompt now carries the brief's exception: a message to someone else is read out before sending unless the person gave its words.
- Reading, opening and looking need no yes. When working through a list with the person, the liaison opens the next item once one is done and starts on it. On 2026-12-17, after the person asked it to "get one ahead", it still asked "Shall I open the next one?" after each ticket and sat idle until "How are you getting on?" and "Go!".
- Both are checked in the prompt the seat is actually started with. The brief's own wording is no longer regex-matched by the test.
