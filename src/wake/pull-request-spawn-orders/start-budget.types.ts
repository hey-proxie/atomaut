import type { CommandRunner } from "../index.types.ts";
import type { Clock } from "../../messaging/sources/watched.types.ts";

/** The time, in ms, the `agent start` calls of one tick have spent so far. */
export type StartSpent = { ms: number; };

/** One call to time: its `run`, its arguments, the clock it is timed by, and the budget's `spent` time it adds to. */
export type TimedStart = { run: CommandRunner; args: string[]; clock: Clock; spent: StartSpent; };
