Step 3 of 3 of HEY-297. `needs_attention` says when a free slot stands beside queued runs none of which can start, a command counts those minutes from the run log, and the guide describes the three steps.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/attention/queue-held.test.ts src/mcp/attention/lanes.test.ts src/mcp/needs-attention.test.ts src/ticket-mode/pool-idle-held.test.ts src/ticket-mode/idle-queue/minutes.test.ts src/ticket-mode/pool-figures.test.ts
```

Consumer-declaration: none -- no host file key or plugin contract changes.
