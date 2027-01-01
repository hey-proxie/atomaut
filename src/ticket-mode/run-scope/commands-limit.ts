// @ts-check
/**
 * A run's bare commands are held to a memory limit in a group beside the agent (HEY-612, `docs/adr/0048-a-runs-bare-commands-are-held-in-a-group-beside-the-agent.md`). A run's scope has two sub-groups: `agent`, with no limit,
 * and `commands`, where each Bash command's shell moves itself (`worker-files/commands-group.sh`) when the run has no bare scope (HEY-676, `bare-scope.ts`), which has the same limit. The kernel kills only inside the group that reached its limit, so it cannot pick the agent.
 *
 * WHATEVER READS A RUN'S SCOPE FROM A PROCESS'S CGROUP goes through {@link scopeCgroupOf}: a process of a run is in one of the sub-groups, not in the scope itself.
 */
import { dirname } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import type { ScopeSeams } from "./scope.types.ts";

export const AGENT_GROUP = "agent";
export const COMMANDS_GROUP = "commands";

const GIB = 1024 ** 3;

/** What all the bare commands of a run may hold together. */
export const COMMANDS_BYTES = 4 * GIB;

/** Above zero, so that tmpfs pages a killed command left in the run's memory folder can be swapped out and do not use up the commands' allowance for good. */
export const COMMANDS_SWAP_BYTES = 2 * GIB;

const CGROUP_ROOT = "/sys/fs/cgroup";

/** A process forked while its parent was being moved is in the scope still, which then takes no controller: moved and asked again, this many times. */
const ENABLE_TRIES = 5;
const ENABLE_TRY_MS = 50;

/** The scope's own cgroup of `cgroup`, which may be one of the scope's sub-groups. PURE. */
export const scopeCgroupOf = (cgroup: string): string => cgroup.replace(new RegExp(String.raw`(\.scope)/(?:${AGENT_GROUP}|${COMMANDS_GROUP})$`), "$1");

/** Whether `cgroup` is a sub-group of a scope. PURE. */
export const isScopeSubGroup = (cgroup: string): boolean => scopeCgroupOf(cgroup) !== cgroup;

/** The cgroup of the slice that the scope of `cgroup` is in, where a command's scope is made beside it. PURE. */
export const sliceCgroupOf = (cgroup: string): string => dirname(scopeCgroupOf(cgroup));

/** The name of the unit of `cgroup`: its last part, or the scope's for a sub-group of one. PURE. */
export function unitNameOfCgroup(cgroup: string): string {
  const own = scopeCgroupOf(cgroup);
  return own.slice(own.lastIndexOf("/") + 1);
}

/**
 * Give the scope at `cgroup` its two groups, the limits of `commands`, and move what is in the scope itself into `agent`, over `seams`. Doing it again changes nothing. THROWS with what refused it. A host whose
 * seams make no group gets none.
 */
export async function makeCommandsGroup(seams: ScopeSeams, cgroup: string): Promise<void> {
  const { makeGroup } = seams;
  if (makeGroup === undefined) return;
  const scope = `${CGROUP_ROOT}${cgroup}`;
  await makeGroup(`${scope}/${AGENT_GROUP}`);
  await makeGroup(`${scope}/${COMMANDS_GROUP}`);
  await handMemoryDown(seams, scope);
  seams.write(`${scope}/${COMMANDS_GROUP}/memory.max`, String(COMMANDS_BYTES));
  seams.write(`${scope}/${COMMANDS_GROUP}/memory.swap.max`, String(COMMANDS_SWAP_BYTES));
}

/** Have the scope at `scope` hand the memory controller to its groups over `seams`, which it can only once it holds no process of its own. */
async function handMemoryDown(seams: ScopeSeams, scope: string): Promise<void> {
  for (let tried = 1; tried < ENABLE_TRIES; tried++) {
    if (enabledOrRefusal(seams, scope) === null) return;
    await seams.wait(ENABLE_TRY_MS);
  }
  const refused = enabledOrRefusal(seams, scope);
  if (refused !== null) throw refused;
}

/** Empty the scope at `scope` into `agent` over `seams` and ask it for the controller. Returns what refused it, or null. */
function enabledOrRefusal(seams: ScopeSeams, scope: string): unknown {
  moveToAgent(seams, scope);
  const enabled = attempt(() => seams.write(`${scope}/cgroup.subtree_control`, "+memory"));
  return enabled.ok ? null : enabled.error;
}

/** Move every process of the scope at `scope` itself into its `agent` group over `seams`. One that cannot be moved, as one that ended, shows when the controller is asked for. */
function moveToAgent(seams: ScopeSeams, scope: string): void {
  const pids = seams.read(`${scope}/cgroup.procs`).split("\n").filter(Boolean);
  for (const pid of pids) attempt(() => seams.write(`${scope}/${AGENT_GROUP}/cgroup.procs`, pid));
}
