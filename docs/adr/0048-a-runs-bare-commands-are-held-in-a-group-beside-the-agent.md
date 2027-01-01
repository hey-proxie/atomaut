# A run's bare commands are held to a memory limit in a group beside the agent

HEY-143 took every memory cap off a run's scope, because a cap there can kill the agent: at a scope's limit the kernel takes the largest process, which is the agent when its commands are each smaller. A command started without `budget run` was then held to nothing. A run's scope now has two sub-groups, and only `commands`, where each Bash command's shell moves itself, has a limit, so the kernel can only kill a command.

## Considered options

- **A cap on the whole scope, with the agent's OOM score lowered.** Tried for HEY-573: the agent was still killed.
- **A scope of its own for every Bash command.** Each needs a call to the user manager, and several commands together would still have no shared bound.
- **Ask every heavy command to use `budget run`.** The brief already asks. A review sub-agent's probe script is not a command anyone knows to be heavy.

## Consequences

- The board and everything that reads a run's scope must follow the sub-groups.
- Since [ADR 0053](0053-a-runs-bare-commands-have-a-scope-beside-the-runs.md) a run's bare commands are in a scope of their own, and the `commands` group is the fallback for a run with none.
- A bare command sees a memory limit, so tools that size themselves from it (`test-workers.ts`, `lint-cache.ts`) take less.
- Node takes a smaller default heap under a limit, so the command's shell sets the heap itself.
