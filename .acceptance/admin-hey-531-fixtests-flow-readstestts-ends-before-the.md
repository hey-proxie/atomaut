The suite's test workers run with `--no-wasm-code-gc`, so V8 no longer runs the collection of WebAssembly code that killed a worker with SIGTRAP and left its test folder behind (HEY-531, nodejs/node#66366). The fixture of `poolFixture` also removes a test's folder only once no read of the board's figures is under way.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/test-host/wasm-code-gc.test.ts src/ticket-mode/board-figures/flow-reads.test.ts src/ticket-mode/board-figures/publish.test.ts src/ticket-mode/retro-figures/kept-answers.test.ts
```

Mutation: remove `beforeRemoval(allFlowReadsSettled);` from `src/ticket-mode/pool-settle/pool-settled-fixture.ts`, and "the fixture removes a test's folder only once the reads the test began have ended" fails. Remove `"--no-wasm-code-gc"` from `scripts/rstest/rstest.config.ts`, and the live test in `wasm-code-gc.test.ts` fails.
