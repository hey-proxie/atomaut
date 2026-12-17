`liveBackgroundWork` counts a Workflow call answered `Workflow launched in background. Task ID: <id>` (or `in a remote CCR session`) as a live `workflows` entry, and a Skill call answered `Skill "<name>" launched (forked execution, running in the background)` with a recorded `agentId` as a live agent, until their task notification or a TaskStop ends them. `liveCount` sums every kind, and the Stop hook and the board's transcript reader both use it. An inline skill, a foreground fork, and a Workflow answer that launched nothing start nothing.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/background-work.test.ts src/ticket-mode/hook.test.ts src/ticket-mode/transcript-background.test.ts
```

Mutation: delete the `["Workflow", WORKFLOW]` entry from `LAUNCHERS` and the two Workflow tests and the hook test fail; delete `["Skill", BACKGROUND_SKILL]` and the background-skill test fails.

Consumer-declaration: none -- no host file key or contract changes.
