The fix round of an open pull request starts before every new ticket that is not urgent (HEY-450). Once such a round does not fit the host, no new work starts past it. A round is asked for the median of its kind's newest five peaks, with at least three of them. `check_in` names each round that has waited over 5 minutes, and for what.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/start-order/open-pull-rounds.test.ts src/ticket-mode/start-order/order.test.ts src/ticket-mode/board-view/open-pull-rounds.test.ts src/ticket-mode/host-pressure/peaks.test.ts src/ticket-mode/host-pressure/admission.test.ts src/ticket-mode/stalls/detect.test.ts src/mcp/check-in/check-in-tool.test.ts
```

Mutation: in `src/ticket-mode/start-order/order.ts`, give every run the same group (`return levelOf(entry, now)` after the urgent case), and the HEY-450 and HEY-276 order cases fail.
