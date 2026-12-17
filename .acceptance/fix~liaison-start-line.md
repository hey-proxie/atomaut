# Acceptance: the assistant liaison's start command fits on one terminal line

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm -s exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts -t "fits on one terminal line"
```

Before: v0.420.0's start command for an assistant liaison was 1708 bytes, and herdr refused it (`agent_start_input_failed: input contains a 1689-byte line but the terminal is in canonical mode`), so the liaison never started. After: 754 bytes on the same host, and the test fails if the rules are put back in the prompt.
