/**
 * The types of `swimlane.ts`'s input and of its test's fixtures.
 */
import type { TraceEvent } from "../store.ts";

/** The input of a swimlane: the row's events, the reading's time and the page's title. */
export type SwimlaneInput = { events: TraceEvent[]; now: number; title: string; };

/** The options of a GitHub record in the fixture: the pull request it is about, and the fields it adds. */
export type GhRecordOptions = { extra?: object; subject?: { pr: number } };

/** The options of a review in the fixture: the head it is at. */
export type ReviewOptions = { headSha: string; };

/** The options of a check-run in the fixture: its window and the head it ran at. */
export type RunOptions = { started: string; completed: string; headSha: string; };

/** The options of a turn in the fixture: where it ends, and what it cost. */
export type TurnOptions = { end: string; costUsd: number | null; extra?: object };

/** The options of a wake in the fixture: the cause it names. */
export type WakeOptions = { causeKey: string; extra?: object };
