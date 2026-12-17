# The spoken progress line no longer holds up the work

The liaison's transcript of 2026-12-17 shows each `chairman:reply` taking 18 to 25 seconds, because a spoken reply returns once it has been said. The one-line "Checking that now." was sent before the work, so the work waited for it, and once it was chained in the same command as the lookup.

- A spoken order, acknowledged aloud or not, now asks for the progress line in the background (`run_in_background`) and the answer in the foreground after the work: `a spoken order asks for a one-line reply ...` and `the acknowledged addendum still asks for a line naming the work ...` (`src/messaging/spoken-persona.test.ts`).
- The order stays right: each reply takes its ticket on the speaker queue when its process starts, so the background line plays before the later answer.

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/messaging/spoken-persona.test.ts src/messaging/converse.test.ts plugins/voice/index.test.ts
```

## No second acknowledgement after the front's

Also on 2026-12-17: the front said "Let me take a look at the code", then the liaison said "Good point. Looking at the console's startup code now." The person heard the same thing twice. With `ack: "front"` (the only setting that declares `acknowledges`), the front always says what will be done, so the liaison's order now asks for the answer only, once, and for one line of progress in the background only past a minute: `the acknowledged addendum asks for the answer only ...` (`src/messaging/spoken-persona.test.ts`). Asked directly with the same brief and three of that session's messages, the front only ever acknowledged ("Let me take a look at the code and see what's loading."), never answered.
