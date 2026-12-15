The Stop hook counts a running background agent (HEY-93), so a run whose only running work is its subagent can end its turn on `working` instead of being told that nothing will wake it. It also counts an agent that a `SendMessage` resumed, and a Bash call that Claude Code moved to the background.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/background-work.test.ts src/ticket-mode/hook.test.ts src/ticket-mode/worker-files.test.ts src/install/house-notes.test.ts
```

Mutation: in `liveWork` (`src/ticket-mode/hook.ts`) leave `work.agents.length` out of the count, and `HEY-93: working with a live background agent is accepted` fails.
