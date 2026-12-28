// @ts-check
/** The guard as the board builds it (HEY-272): the record in the board's tickets directory, beside the queue file. */

import { join } from "node:path";

import { log } from "../pool/pool-state.ts";
import type { Guard } from "./post.types.ts";
import { missingTicketsPath } from "./record.ts";

/** The guard of the board in `stateDirectory`, on the clock `now`, saying its lines on the board's log. */
export const boardGuard = (stateDirectory: string, now: Guard["now"]): Guard => ({ path: missingTicketsPath(join(stateDirectory, "tickets")), now, log });
