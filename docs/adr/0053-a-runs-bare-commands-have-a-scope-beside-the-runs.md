# A run's bare commands have a scope beside the run's

On a full host an agent waited behind tests and builds. Its run's CPU quota was shared with its own bare commands, so a busy command stopped the agent too, and a CPU weight inside a run's scope ranks nothing against another run. Each run's bare commands now run in a scope of their own beside the run's. It has a low weight and holds the quota and the 4 GiB limit, while the run's own scope, with the agent in it, has the highest weight.

## Considered options

- **Weights for the `agent` and `commands` groups inside the run's scope.** This protects an agent from its own commands only. Beside other runs' commands its p95 wait was 5 to 6 ms, against 0.07 ms with separate scopes. A higher weight for the whole scope lifted its commands over the leased checks as well.
- **`cpu.idle` for the commands, or a short scheduler slice for the agent.** Both were measured, and neither came near the separate scope.
- **A scope for each Bash command.** ADR 0048 rejected it: each needs a call to the user manager, and the commands would share no memory limit.

## Consequences

- A scope with no process ends, so a small keeper process holds each one open.
- The groups of ADR 0048 stay as the fallback for a run that has no such scope.
- The agent has a quota of 4 cores of its own, so that what it starts itself cannot take the host at the highest weight.
- A reviewer's commands still share its scope, because its memory cap is on the whole of it (ADR 0047).
