/**
 * The types of `trace.ts`: the commands it runs, and the shapes its tests build.
 */

import type { TraceEvent } from "./store.ts";

/** A command of the trace, run for its effect. */
export type TraceCommand = () => unknown;

/** A turn or event of a test, known by its id. */
export type IdentifiedEvent = { id: string; };

/** A turn of a test, with the wake it is about. */
export type WakeTurn = { id: string; wakeId: string; };

/** A turn of a test, with the row, pull request and cause it is about. */
export type LeadTurn = Pick<TraceEvent, "row" | "pr" | "cause">;

/** The fields a GitHub event of a test adds: its review state, its head, and its queue outcome. */
export type GithubExtra = { state?: string; headSha?: string; outcome?: string; };
