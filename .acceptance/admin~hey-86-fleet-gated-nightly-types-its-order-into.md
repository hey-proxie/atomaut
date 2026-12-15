HEY-86: `fleet:batch-now` asks the usage allowance before it types into `orchestrator`. While that seat is out of allowance, or during the account's Claude pause, it reports `not-woken` with the reason and sends herdr neither `/clear` nor the order. Its #914 comment, posted before the seat is asked, no longer says it is waking the seat.

The block runs typecheck and lint, then `fleet-gated-nightly.test.ts`, which drives the real `performFiring` over a recording herdr, a temporary state directory and a temporary transcript.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/fleet-gated-nightly.test.ts
```

Mutation: with `?? allowance(SESSION)` taken out of `wakeSeat` in `src/fleet-gated-nightly.ts`, the cases `HEY-86: an idle seat that is out of allowance is not-woken...` (both), `HEY-86: by default the pause recorded in the state directory refuses the wake`, `...the seat's own `agent get` is asked...` and `...a seat whose own transcript ends on the limit message is not-woken` fail.
