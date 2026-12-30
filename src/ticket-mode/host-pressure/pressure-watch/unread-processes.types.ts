import type { RunProcess } from "../host-readings/run-processes.types.ts";
import type { Tally } from "./hold.types.ts";

/** What a hold keeps of a process that runs. */
export type TallyOf = (process: RunProcess) => Tally;
