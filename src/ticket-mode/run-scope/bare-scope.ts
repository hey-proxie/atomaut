// @ts-check
/**
 * A run's bare commands run in a scope of their own beside the run's, its BARE SCOPE (HEY-676, `docs/adr/0053-a-runs-bare-commands-have-a-scope-beside-the-runs.md`): `<unit>-bare-<time>.scope`, with the `<time>` of the run's
 * own `<unit>-<time>.scope`. A CPU weight inside a scope ranks nothing against another run, so the commands have to leave it. The run's own scope, with the agent in it, weighs {@link AGENT_WEIGHT}, which also marks it as one that
 * has a bare scope: a run made by an earlier release weighs less, and is left as it is. Each Bash command's shell moves itself there (`worker-files/commands-group.sh`).
 *
 * systemd ends a scope with no process, so a KEEPER (`sleep infinity`) holds it open. It ends when the scope is stopped.
 */
import type { BareScope, Keeper } from "./bare-scope.types.ts";
import { COMMANDS_BYTES, COMMANDS_SWAP_BYTES, sliceCgroupOf } from "./commands-limit.ts";
import { bareScopeName } from "./end-left-scopes/scope-names.ts";
import type { ScopeSeams } from "./scope.types.ts";

/** The CPU weight of a run's own scope, the highest there is. */
export const AGENT_WEIGHT = 10_000;

/** The CPU weight of a bare scope, which is a check's. */
export const BARE_WEIGHT = 25;

const CGROUP_ROOT = "/sys/fs/cgroup";

/** What a bare scope has beside a run scope's own properties: its weight, and the limit of all the run's bare commands. */
export const BARE_PROPERTIES: readonly (readonly string[])[] = [["CPUWeight", "t", String(BARE_WEIGHT)], ["MemoryMax", "t", String(COMMANDS_BYTES)], ["MemorySwapMax", "t", String(COMMANDS_SWAP_BYTES)]];

/** Whether the run's scope at `cgroup` weighs what a run with a bare scope does, as `seams` read it. One that cannot be read does not. */
export function weighsAsAgent(seams: ScopeSeams, cgroup: string): boolean {
  return textOf(seams, `${CGROUP_ROOT}${cgroup}/cpu.weight`) === String(AGENT_WEIGHT);
}

/** Whether the bare scope of the run's scope at `cgroup` holds a process, as `seams` read it. */
export function hasBareScope(seams: ScopeSeams, cgroup: string): boolean {
  const name = bareScopeName(cgroup.slice(cgroup.lastIndexOf("/") + 1));
  return name !== null && textOf(seams, `${CGROUP_ROOT}${sliceCgroupOf(cgroup)}/${name}/cgroup.procs`) !== "";
}

/** Make the bare scope `scope` with `start`, over `seams`, around a keeper of its own that names `session`. THROWS with what refused it. Seams with no `startKeeper` make none. */
export async function makeBareScope({ seams, scope, session, start }: BareScope): Promise<void> {
  const keeper = await seams.startKeeper?.(session);
  if (keeper !== undefined) await hold(keeper, { seams, scope, start });
}

/** Start `scope` around `keeper` with `start`, over `seams`. A keeper no scope took is ended. */
async function hold(keeper: Keeper, { seams, scope, start }: Omit<BareScope, "session">): Promise<void> {
  try {
    await start({ seams, scope, isLeft: () => false }, keeper.pid);
  } catch (error) {
    keeper.end();
    throw error;
  }
}

/** The text of `path` as `seams` read it, trimmed, or empty when it cannot be read. */
function textOf(seams: ScopeSeams, path: string): string {
  try {
    return seams.read(path).trim();
  } catch {
    return "";
  }
}
