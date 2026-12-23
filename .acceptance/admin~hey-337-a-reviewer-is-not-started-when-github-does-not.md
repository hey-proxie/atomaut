A review claim that GitHub does not show at once is read back up to five times, after waits of 0.5, 1, 2 and 2 seconds, before the board gives up (HEY-337, step 1 of 2).

- `src/ticket-port/review-claim.ts`: `claimHead` reads the claim back until a read shows a live claim or a verdict. Another instance's claim is `held` at once. A read that fails is made again. The claim is written once. No read begins 10 s after the first read-back, so reads that hang are not made five times. It takes an optional `wait` and `clock`.
- `plugins/atomic-reviewer/port.ts`: passes its `sleep` seam as `wait`.
- `src/plugins/manifest.ts`: the `claimHead` type has `wait`.

Not in this step: the sweep still awaits each look, and the log does not yet say when a refused claim is tried again (step 2).

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-port/review-claim.test.ts plugins/atomic-reviewer/two-pools.test.ts
```
