import type { Pacing } from "./pacing.types.ts";
import type { Scope } from "./vocabulary.ts";
import type { readLanes } from "./tick/tick-decisions-and-flags.ts";

/** The tick's pacing pool, once it is probed: `undefined` until the first read asks for it. */
export type TickPoolState = { pacing?: Pacing };
/** One other repository's scope, with the lanes read for it. */
export type ScopeLanesRead = { scope: Scope; read: ReturnType<typeof readLanes>; };
