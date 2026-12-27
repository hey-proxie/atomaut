import type { Tally } from "./hold.types.ts";
import type { RunProcess } from "./run-processes.types.ts";

/** What a hold keeps of a process that runs. */
export type TallyOf = (process: RunProcess) => Tally;
