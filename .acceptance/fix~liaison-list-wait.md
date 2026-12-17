# Acceptance: the assistant waits for the person's call before moving on

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm -s exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts -t "write"
```

Seen 2026-12-17 17:32: the liaison read PX-776 out, and 25 s later, with no message from the person, opened PX-774. The rule now says that telling the person about an item is not doing it, and the brief quotes it word for word.
