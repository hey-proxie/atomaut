The host keeps a floor of memory free (`src/ticket-mode/jobserver/floor.ts`: 4 GB or a sixth of a small host, half as much again when under a quarter of swap is free), and no lease or start is admitted under it. The trace ingest and pages publisher take a lease for their measured need and are put off when it does not fit. The board's instance and UI run at `MemorySwapMax=0`, and the trace units at `OOMScoreAdjust=500` and `CPUWeight=25`.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver src/ticket-mode/host-pressure/admission.test.ts src/trace/memory-share.test.ts src/trace/publish.test.ts src/trace/freshness.test.ts src/install/service-oom.test.ts src/packaging/trace-weekly-post.test.ts
```

The replay of case 3 with real memory is not in the block, since it fills the host's memory and needs a board on 127.0.0.1:4747. Run it on an idle host with at least 12 GB available:
`atomaut budget run --name=hey-249-replay --jobs=2 --memory=12G -- env ATOMAUT_HOST_TESTS=1 node --import ./src/test-host-setup.ts --test src/ticket-mode/jobserver/memory-replay.host.test.ts`

`src/packaging/host-units.test.ts` (the trace units' two new lines) is left out of the block: it needs git history, which the acceptance job does not have. The full suite runs it.

Mutation: make `shortReason` in `floor.ts` answer null, and "HEY-249: under the floor a lease waits" fails.

Consumer-declaration: none -- no host file key changes. `host:install` rewrites installed trace units with the two new lines.
