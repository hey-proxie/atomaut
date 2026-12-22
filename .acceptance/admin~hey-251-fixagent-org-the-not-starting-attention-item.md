The `not-starting` item of `needs_attention` counts the stall the watchdog counts (`noStartForMs`), so a run that became startable seconds ago does not raise it. It is also listed when the watchdog's last restart was `no-start`, no run has started since, and none has for over 20 minutes, because each restart resets the watchdog's count (HEY-251).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/needs-attention.test.ts src/mcp/board-holds.test.ts src/mcp/attention/not-starting-fit-hold.test.ts
```

Mutation: pass `runs.sinceLastStartMs` in place of `noStartForMs(...)` in `stallWords`, and the "startable for 30 s" case fails.

Consumer-declaration: none -- no host file key or contract changes.
