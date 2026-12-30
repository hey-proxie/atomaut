// @ts-check
/**
 * What the sweeps of one pool keep between runs, so the code host and the doctor are not read each minute.
 */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { emptyReleaseMemory } from "../due/release-reading.ts";
import type { SweepMemory } from "../sweep.types.ts";

const memory = new WeakMap<PoolContext, SweepMemory>();

export const memoryOf = (context: PoolContext): SweepMemory => {
  const held = memory.get(context) ?? { doctor: null, runs: new Map(), branches: new Map(), stacks: new Map(), releases: emptyReleaseMemory() };
  memory.set(context, held);
  return held;
};
