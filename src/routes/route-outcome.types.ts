import type { DecisionDeps as DecisionDependencies } from "../decisions/decision-provider.ts";
import type { Diagnostic } from "./index.types.ts";
import type { RouteOutcome } from "./route-outcome.ts";

/**
 * What is known of a closed row. `compactions` is carried because the report's own row shape has it and the caller has it to hand; none of the four outcomes reads it (the
 * window's verdict, `window too small`, is `recordWindowTooSmall`'s line, once per row, and is a different question).
 */
export type RouteOutcomeFacts = { mergedPr: boolean; rejectedReviews: number; escalated: boolean; compactions: number };

/** The decision-log dependencies a closed row's outcome is read and written with. */
export type ClosedRowDependencies = Pick<DecisionDependencies, "logPath" | "now" | "diagnostic" | "read" | "switches" | "switchesPath">;

/** The site of a closed row's outcome: the row, what is known of it, the dependencies, and the log's path. */
export type OwedSite = { row: number; facts: RouteOutcomeFacts; dependencies: ClosedRowDependencies; logPath: string };

/** What the locked write needs: the row's outcome, its log and lock, and the dependencies it is read and appended with. */
export type LockedWrite = { row: number; outcome: RouteOutcome; dependencies: ClosedRowDependencies; logPath: string; lock: number; lockPath: string; diagnostic: Diagnostic };

/** One line of the decision log as a test reads it: the use, the row it is for, and the outcome when it has one. */
export type LoggedLine = { use: string; id?: string; outcome?: string };

/** The fields of a log line the outcome is looked for in. */
export type LineEntry = { use?: unknown; id?: unknown; outcome?: unknown };

/** The options of a read that a rival close-out lands during, in a test: what the rival does, and whether its read is stale. */
export type RivalOptions = { rival: () => void; stale: boolean };
