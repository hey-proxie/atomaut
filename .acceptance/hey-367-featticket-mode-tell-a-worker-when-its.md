The board tells a worker, once, when the background command its run waits on has used almost no CPU and written no new output for 10 minutes (the command, its task id, since when, and which children are open); a command started by a subagent, a poll loop, and a command with a process the board may not read are not told. A wait that is meant is left alone, and nothing is stopped.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/stalled-commands src/ticket-mode/host-pressure
npm run typecheck
```
