# The spoken progress line no longer holds up the work

The liaison's transcript of 2026-12-17 shows each `chairman:reply` taking 18 to 25 seconds, because a spoken reply returns once it has been said. The one-line "Checking that now." was sent before the work, so the work waited for it, and once it was chained in the same command as the lookup.

- A spoken order, acknowledged aloud or not, now asks for the progress line in the background (`run_in_background`) and the answer in the foreground after the work: `a spoken order asks for a one-line reply ...` and `the acknowledged addendum still asks for a line naming the work ...` (`src/messaging/spoken-persona.test.ts`).
- The order stays right: each reply takes its ticket on the speaker queue when its process starts, so the background line plays before the later answer.

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/messaging/spoken-persona.test.ts src/messaging/converse.test.ts plugins/voice/index.test.ts
```
