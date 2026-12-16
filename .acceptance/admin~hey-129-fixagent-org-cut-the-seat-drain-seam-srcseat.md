The liaison's early delivery (`seat-drain.ts`) no longer imports any `src/wake/` module, so a change to one no longer runs the tests behind the chairman's `converse.ts` through it. It delivers to its one seat through `ticket-mode/seat-prompt/seat-delivery.ts`: the tick's batching, keep-or-clear, typed text and drop, moved there unchanged and imported back by `wake`. One wording differs: a seat that is absent or busy is refused in `prompt:session`'s words rather than the tick's. The watch reads the canary flag from `seat-prompt/canary-state.ts`, and the tracker writer takes `rows` from `plugins/row-mode.ts`, so the listener and the watch still find their code host in the checkout's host file.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/packaging/row-mode-cycle.test.ts src/seat-drain.test.ts src/ticket-mode/seat-prompt/seat-delivery.test.ts src/wake/seat-delivery-parity.test.ts src/messaging/ticket-host-delivery.test.ts src/messaging/github-writer-code-host.test.ts
```

Mutation: import `foldFyis` from `wake/fyi-queue.ts` in `seat-drain.ts` again and "the reviewer gate and its port reach no row-mode module at any depth" fails; pass `followUp: false` in `typePrompt` (`seat-delivery.ts`) and "a resumed order" of the parity test fails; call `drop` before the refusal check in `deliverBatch` and "a prompt herdr refuses drops nothing and records no order" fails; take `rows` from `plugins/rows.ts` in `messaging/github-writer.ts` again and "loading the tracker writer registers what row mode reads of the checkout" fails.
