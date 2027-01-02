# HEY-698 step 1 of 2: hc's implementation of the terminals interface

Adds `src/ticket-mode/terminals/core/`: a client for Herdr Core's socket and every operation of `Terminals` over it. Nothing in the board calls it yet.

The block passes when the client's, the lost answers', the refusals' and HEY-697's contract tests pass. The run on the pinned real hc needs its archive and
the network, so it is the `herdr-core` workflow's.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test "src/ticket-mode/terminals/**/*.test.ts" src/packaging/herdr-core/herdr-core-workflow.test.ts
```
