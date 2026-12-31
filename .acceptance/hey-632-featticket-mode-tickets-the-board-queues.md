# Filled tickets run side by side while a person's ticket would still find room (HEY-632)

A filled ticket (one the board queued itself) no longer waits for every other filled one. Another starts while filled runs hold fewer than half of the places, a second place is free, and a person's ticket would still find a core and its memory. A person's `queue` of a filled ticket makes it a person's.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/filled-tickets/give-way.test.ts src/ticket-mode/host-pressure/pool-fit.test.ts src/ticket-mode/queue/person-actions/queue-rechoose.test.ts src/ticket-mode/server/queue-requests.test.ts src/ticket-mode/self-queued/after-priority.test.ts src/mcp/action-tools.test.ts
node -e 'process.exit(/run one at a time: one counts|also queued: one at a time/.test(require("fs").readFileSync("docs/guide/ticket-mode.md","utf8")) ? 1 : 0)'
```
