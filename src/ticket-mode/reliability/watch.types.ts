import type { FigureSpec } from "./figures.types.ts";

/** What a watch is doing: waiting for the ticket to be completed (`open`), watching its figure (`watching`), breached and not yet reopened (`breached`), reopened by the board (`reopened`), or its window closed clean (`held`). */
export type WatchState = "open" | "watching" | "breached" | "reopened" | "held";

/** One reading of the figure: when, and the number. */
export type Reading = Readonly<{ at: number; value: number }>;

/** The figures of the board when a watch breached, in the words of the ticket's comment. */
export type Readings = Readonly<{ at: number; lines: readonly string[] }>;

/** One ticket the board watches: its figure, where the watch stands, and what the board has done for it. */
export type Watch = Readonly<{
  key: string;
  title: string;
  url: string | null;
  /** The figure it watches, or null while the ticket names none (and `why` says what is wrong with its line, or that it has none). */
  spec: FigureSpec | null;
  why?: string;
  /** Where the spec came from: the ticket's own `Figure:` line, or the board's table for a ticket closed before the watch (`BACKFILLED`). */
  origin: "ticket" | "backfill";
  state: WatchState;
  /** When the ticket was seen completed. */
  closedAt?: number;
  /** When the window began: the first sweep that read the fix as installed on this host. */
  began?: number;
  /** How many times the figure was read since the window began, the latest reading and the highest. */
  reads: number;
  last?: Reading;
  peak?: Reading;
  /** The breach: the reading that crossed the threshold and every figure the board served then. Kept so a reopen that failed is made again with the same words. */
  breach?: Readonly<{ reading: Reading; readings: Readings }>;
  /** How many times the board has reopened this ticket. */
  reopens: number;
  /** When the board moved the ticket out of its completed state, and whether its comment with the readings and its place on the queue are done. */
  reopenedAt?: number;
  commented?: boolean;
  queued?: boolean;
  /** The release this host ran when the board first saw a fix merged after the reopen (null when it could not read one). The new fix is installed only once a release other than this one is (A11-366 review): the files of the first fix's pull request are still in the tool folder, so they say nothing of the second. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- releaseAtFix is null when the release could not be read at the fix (sweep.ts:248 reads it as released) and left out before a fix is seen (sweep.ts:247 and :286 test for it)
  releaseAtFix?: string | null;
  /** Set when {@link releaseAtFix} was noted because the ticket stayed completed with no fix merged on its run log (a fix made by hand): a merge recorded after all notes the release again, as the first sweep that saw it. */
  closeTakenForFix?: boolean;
}>;

/** What one sweep knows of a watch: the clock, whether the tracker has the ticket completed (null when it could not say), whether its fix is installed, and the figure's reading with every figure then (null when the board served none). */
export type Facts = Readonly<{ now: number; completed: boolean | null; installed: boolean; read: Readonly<{ value: number; readings: Readings }> | null }>;

/** The fields a test sets on the facts of a sweep, with the reading's value to set as well. */
export type FactsOverrides = Partial<Facts> & { value?: number };
