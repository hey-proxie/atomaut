The scorecard gains rollbacks and escaped defects, each within 14 days of the merge, from what merged pull requests' descriptions say they follow (HEY-636, step 3 of 4). The fixtures' totals are worked out by hand in the tests.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/scorecard/quality.test.ts src/ticket-mode/scorecard/scorecard.test.ts src/ticket-mode/scorecard/human-time.test.ts plugins/github/pulls/merged-pulls/merged-pulls.test.ts src/ticket-mode/retro-figures/route.test.ts
```
