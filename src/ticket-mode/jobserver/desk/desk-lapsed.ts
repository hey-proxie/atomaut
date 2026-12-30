// @ts-check
/** Which leases have no holder any more (HEY-143). PURE. */
import type { DeskSeams } from "../desk.types.ts";
import type { Lease } from "../index.types.ts";
import { isUnseenPid } from "../socket/sandbox-pid.ts";

/** How long a detached lease of a person's shell stands with no heartbeat. */
export const DETACHED_IDLE_MS = 3_600_000;

/** Whether the holder of `lease`, last heard of at `beat`, is gone, by what `isAlive`, `now` and `look` read of the host. PURE. */
export function isLapsed({ isAlive, now, look }: Pick<DeskSeams, "isAlive" | "now" | "look">, lease: Lease, beat: number): boolean {
  if (lease.detached !== true) return !isAlive(lease.pid);
  if (lease.unit === null) return now() - beat >= DETACHED_IDLE_MS;
  const { sample } = look();
  return !("unavailable" in sample) && sample.scopes.every((scope) => scope.unit !== lease.unit);
}

/** Whether the process `pid` was found on the host and lives, by `isAlive`: one not found in its sandbox has nothing but a connection to end a lease by (HEY-610). */
export const isFoundAlive = ({ isAlive }: Pick<DeskSeams, "isAlive">, pid: number): boolean => !isUnseenPid(pid) && isAlive(pid);
