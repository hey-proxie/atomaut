import type { WatchReader } from "../watch.types.ts";
import type { RowComment } from "./requests/latest-brief.types.ts";
import type { ChairmanOption } from "./requests/options-block.types.ts";
import type { Walk } from "./requests/steps.types.ts";

/** A request's row: its number, title, link and comments. */
export type RequestRow = { number: number; title: string; url: string; comments?: RowComment[] };

/** The arguments of `requestEvent`, read from one row. */
export type RequestEventQuery = { repo: string; row: RequestRow; now: number; position?: number; };

/** What `requestEvent` makes of one row: the event, if any, the buttons, the procedure, the act, and why it was refused. */
export type RequestEventReading = { event: Record<string, unknown> | null; options: ChairmanOption[]; walk: Walk | null; act: string | null; problem: string | null; };

/** The row and the clock of the event a brief becomes. */
export type BriefEventQuery = { repo: string; row: RequestRow; now: number; position: number; };

/** The lines, act, buttons and procedure of a brief that become an event. */
export type BriefEventParts = { lines: string[]; act: string | null; options: ChairmanOption[]; walk: Walk | null; };

/** Hands out 1, 2, 3 and so on, one per call. */
export type NextNumber = () => number;

/** What one row's brief reading gives back: its event, its options and its problem, each none when absent. */
export type ObservedRow = { events: Record<string, unknown>[]; options: { id: string; label: string; }[]; problems: string[]; };

/** The options of the watch rig: the GitHub reads it runs over and the day it starts on. */
export type WatchRigOptions = { github: WatchReader; startIso?: string; };

/** A message the fake provider sent, as the assertions read it. */
export type SentMessage = { text: string; };

/** A pull the fake code host holds: its number, its rollup and its labels. */
export type PullSpec = [number, unknown[] | undefined, string[]?];

/** Command builders, by operation name, each taking the request and giving the argv it runs. */
export type ArgvBuilders = Record<string, (request: ReadAsk) => string[]>;

/** What an operation of the fake code host is asked, cut to what the builders and the run read. */
export type ReadAsk = { path: string; run: (argv: string[]) => Promise<string> };

/** A row that carries its number. */
export type NumberedRow = { number: number; };

/** One row as a test hands it to be read: its number, its comments, and any other field. */
export type ObservedInput = { number?: number; comments?: unknown[] } & Record<string, unknown>;
