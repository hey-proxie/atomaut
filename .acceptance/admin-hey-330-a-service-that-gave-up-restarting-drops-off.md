A failed unit of ours stays on `needs_attention` for as long as it is failed, the terminal's item names who holds its port, and the event tunnel is not shipped where the exposure is `local` (HEY-330).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/units-down/units-down.test.ts src/ticket-mode/failure-alerts/sweep.test.ts src/install/terminal-holder/holder.test.ts
npm run typecheck
```

The tunnel's cases, in `src/host-units/unit-asks.test.ts` and `src/event-tunnel.test.ts`, need git history, so they are not in the block: CI's full suite runs them.

Mutation: make `isListed` in `src/ticket-mode/units-down/own-host.ts` accept any `UnitFileState`, and the "disabled on purpose is not listed" case of `units-down.test.ts` fails.

Consumer-declaration: none -- no host file key or plugin contract field a consumer must set changes.
