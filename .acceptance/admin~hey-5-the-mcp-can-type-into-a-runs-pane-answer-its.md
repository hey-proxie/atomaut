HEY-5, step 1 of 2: a person's session can act on a run's terminal through `agent-org mcp`, not only read it. `pane_input` types a line, keys, or one choice of the dialog the pane shows, into a running or parked run's pane; `close` closes a parked run's workspace; and `needs_attention` lists a running run whose agent has sat idle at its prompt for over 10 minutes. Every one of these needs `confirm: true` where it changes something, and no ticket run reaches `pane_input` or `close`.

The block runs typecheck and lint, then the tests this change adds or edits. `src/ticket-mode/pane-input-route.test.ts` drives a real pool over a fake herdr with the recorded panes: on the "Bypass Permissions mode" dialog, `choice: "Yes, I accept"` sends `down enter` to the run's own pane, and the log, the run log and the returned screen carry the leak patterns' replacements. On the same dialog a `text` is refused and nothing is typed, and `choice: "No"` does not name "Yes, I know the risk".

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pane-input-route.test.ts src/mcp/pane-input-tool.test.ts src/mcp/action-tools.test.ts src/mcp/needs-attention.test.ts src/mcp/pane-tool.test.ts src/mcp/server.test.ts src/ticket-mode/hook-mcp.test.ts src/ticket-mode/hook-pane-route.test.ts src/ticket-mode/pane-route.test.ts
```

`src/ticket-mode/server.test.ts` (the board's route and the list's idle clock) and `src/ticket-mode/pool-resume.test.ts` (the idle watch's background mark) are not in this block; CI's suite runs them.
