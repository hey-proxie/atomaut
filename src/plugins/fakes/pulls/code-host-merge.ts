// @ts-check
/** The fake code host's operations of arming, the sweep, the merge guard and the merge queue's dispatcher, over the world. Each is a module in `code-host-merge/`. */
import type { FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import type { ArmingOperations, DispatcherOperations, GuardOperations, SweepOperations } from "./code-host-merge.types.ts";
import { armingOperations } from "./code-host-merge/arming.ts";
import { dispatcherOperations } from "./code-host-merge/dispatcher.ts";
import { guardOperations } from "./code-host-merge/merge-guard.ts";
import { sweepOperations } from "./code-host-merge/sweep.ts";

/**
 * The operations of arming, the merge guard and the merge queue's dispatcher, over the world.
 * @param world the seeded world the operations read and write
 */
export function mergeOperations(world: FakeRowsWorld): ArmingOperations & SweepOperations & GuardOperations & DispatcherOperations {
  return { ...armingOperations(world), ...sweepOperations(world), ...guardOperations(world), ...dispatcherOperations(world) };
}
