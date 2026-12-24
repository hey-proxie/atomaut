// @ts-check
/** The guard as the board builds it (HEY-272): the record in the board's tickets directory, beside the queue file. */

import { join } from "node:path";
import { log } from "../pool/pool-state.ts";
import type { Guard } from "./post.ts";
import { missingTicketsPath } from "./record.ts";

/** The guard of the board in `stateDir`, on the clock `now`, saying its lines on the board's log. */
export const boardGuard = (stateDir: string, now: () => number): Guard => ({ path: missingTicketsPath(join(stateDir, "tickets")), now, log });
