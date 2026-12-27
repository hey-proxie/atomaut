On a board whose host has I/O `full avg10` at 10% or more, `check_in` names the programs and runs, of the board user's processes, whose threads wait for a forced save, under `Pressure:`, and `GET /api/host` gives the same figures (HEY-487, step 1 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/forced-saves.test.ts src/ticket-mode/server/forced-saves-wiring.test.ts src/mcp/check-in/check-in-tool.test.ts src/ticket-mode/board-routes/host-route.test.ts
```

Mutation: drop `...diskLine(host)` from `hostPart` in `check-in-text.ts` and `check-in-tool.test.ts` fails; drop `void parts.forcedSaves.onSample(sample)` from `afterLook` and `forced-saves-wiring.test.ts` fails.

Consumer-declaration: none -- no host file key changes; `GET /api/host` gains the optional `pressure.forcedSaves`.
