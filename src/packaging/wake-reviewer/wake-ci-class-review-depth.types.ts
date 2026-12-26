import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

/** The parts of a red CI world a test may change: the checks on `main` and on other pull requests, the log, the attempt and the head. */
export type RedWorldOverrides = { main?: unknown[]; others?: unknown[]; log?: string; attempt?: number; sha?: string };
/** A pull request the readers are asked about, by its number. */
export type PullRequestRef = { number: number };
/** A reading that says whether the merge commit the run checked out is superseded. */
export type StaleReading = { stale: boolean };
/** The stand-ins of one wake tick: the herdr calls the tick makes, as they are recorded, and the program answers it runs against. */
export type TickStandIns = { herdr: string[]; answer: StandIn };
