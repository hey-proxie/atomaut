/** A repair that makes something in the tracker. */

import type { PluginRepairs, Repair } from "../../../src/plugins/manifest/doctor.types.ts";
import type { CreationWords, RepairWork } from "../checks.types.ts";

/** A repair from `repairs` that makes `creates` in the tracker by `work`, and then does what `andThen` says: it runs only where a person consented (`Repair.creates`). */
export const creating = (repairs: PluginRepairs, { creates, andThen = "" }: CreationWords, work: RepairWork): Repair =>
  ({ ...repairs.guarded(`create ${creates}${andThen}`, work), creates });
