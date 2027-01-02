Five wrong or missing answers of the tool are mended (HEY-672, step 1 of 2): the trace report's product and org classes with no tool tracker, the source of a missing provider block, the address the reboot note reads for the trace pages, the message listener's connect limit and error codes, and the retired `ready-audit` nightly job.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/trace/github-reads/github-merged-reads/row-reads.test.ts src/ticket-mode/providers/providers.test.ts src/plugins/activation/host-exposure.test.ts src/host-kernel/trace-pages-address.test.ts src/messaging/core-ledger.test.ts src/messaging/listen/connect-limit.test.ts src/messaging/listen/connect-limit.e2e.test.ts src/outside/outside-nightly.test.ts
```

Mutation: in `classByRegion` (`src/trace/github-reads/github-merged-reads/row-reads.ts`) return `"product"` for every readable row, and `with no tracker declared for the tool, a row is classed by its Region, and an unreadable one is neither class` fails.
