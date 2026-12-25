import type { Scope } from "./vocabulary.ts";
import type { readLanes } from "./tick/tick-decisions-and-flags.ts";

/** One other repository's scope, with the lanes read for it. */
export type ScopeLanesRead = { scope: Scope; read: ReturnType<typeof readLanes>; };
