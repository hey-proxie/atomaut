With the voice front acknowledging each message aloud, the liaison replies once with the answer, and does not say a holding line of its own.

Stacked on #2426, which stopped the voice plugin editing the minted message to say this (the chairman check refused the copy). This says it where that check does not apply: in the order's spoken addendum, chosen by a provider capability.

The acceptance criteria, and the test that proves each:

- A provider may declare `capabilities.acknowledges` (`provider-contract.ts`). The voice provider declares it when `ack` is `"front"`, and not otherwise: `ack front: the message the front passes on reaches the liaison as the very value the inbound minted ...` and `what it declares: spoken, 600 characters ...` (`plugins/voice/index.test.ts`).
- `spokenProvenanceText` with `acknowledges` swaps the holding-line rule for `ACKNOWLEDGED_LINE`; without it the rule stays: `its orders swap the holding-line rule ...` (`src/messaging/spoken-persona.test.ts`).
- `createConverse` with `acknowledges` sends the liaison that order: `createConverse with acknowledges sends the liaison that order` (same file).
- The listener builds its converse with `converseFor(provider.capabilities, ...)`, which takes `spoken` and `acknowledges` from the provider's declaration. `converseFor: the listener's converse, from the provider's capabilities` (same file) runs it for an acknowledging, a plain spoken and a written provider and reads each order. Mutations: `converseFor` passing `acknowledges: false` fails it, and so does `spoken: false`. `it builds converse from the provider's own capabilities, through converseFor` pins the listener's call.
- The listener's own wiring hands the capability on: `the listener wires converse from its provider's own capabilities` runs `wireListener` with a fake provider and queue (the new `provider` and `conversePorts` deps, which the listener leaves out) and reads the order. With `listen.ts` passing `acknowledges: false` it fails (checked: 2 of 11 failed).

Lint: touching `converse.ts` brought its file under lint, so its doc comments now name every parameter, and `attempt`, `dispatch` and `verifiedEntry` take one `Delivery` (recipient and text) in place of two arguments. The source check in `converse.test.ts` follows the new call shape, and still finds the two calls, the liaison first and the fallback second. The suppressions no longer used are pruned.

Consumer declaration: `capabilities.acknowledges` is optional and new; providers that do not declare it are unchanged.

Acceptance:
```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp npx -y pnpm@10.34.5 -s exec rstest run --config scripts/rstest/rstest.config.ts src/messaging/spoken-persona.test.ts src/messaging/converse.test.ts plugins/voice/index.test.ts
```
