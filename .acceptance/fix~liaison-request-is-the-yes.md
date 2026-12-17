# A write the person asked for is their yes

On 2026-12-17 the person said "So we'll cancel it" about PX-775. The liaison read the comment back and waited; it took "How are you getting on?", "Why is it taking so long?" and "Yes" before it posted, about three minutes. PX-797 went the same way.

- The assistant's start prompt now says a write the person asked for is already their yes; it asks first only for writes it proposes, reads out a message to someone else before sending it, and answers a spoken message with one written line. Push, merge and secrets stay barred: `an assistant seat is started told that a write the person asked for is their yes ...` (`src/ticket-mode/liaison/seat.test.ts`).
- The brief no longer asks for a second yes.

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts
```
