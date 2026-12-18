# Acceptance: the assistant edits its own comment rather than posting another

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm -s exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts -t "edit its own comment"
```

Seen 2026-12-17: the liaison posted three comments on one Linear ticket where the person wanted the first edited, and combined them by hand. The test follows a real start to the brief the seat reads and checks the rule is there; it fails without it.
