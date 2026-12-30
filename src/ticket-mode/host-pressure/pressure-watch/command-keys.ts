// @ts-check
/** What `hold.ts` and `command-choice.ts` both decide by. */
import type { ProcessIdentity } from "./hold.types.ts";

/** The share of all runs' total that a run needs to be named the cause. */
export const CAUSE_SHARE = 0.5;

/**
 * A process by its pid and start time, so a pid another process reused is another key. PURE.
 *
 * @param process the process, by `pid` and `started`
 * @param process.pid its pid
 * @param process.started its start time
 */
export const keyOf = ({ pid, started }: Readonly<ProcessIdentity>): string => `${pid}:${started}`;
