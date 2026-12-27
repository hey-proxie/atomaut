import type { Tally } from "./hold.types.ts";
import type { RunProcess } from "./run-processes.types.ts";
import type { rig } from "./watch.test.support.ts";

/** What a hold keeps of a process that runs. */
export type TallyOf = (process: RunProcess) => Tally;

/** The made-up host the tests of the unread processes run on. */
export type Host = ReturnType<typeof rig>;
