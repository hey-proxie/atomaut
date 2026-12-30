import type { PullHead } from "../../board-view/view-types-and-filters.ts";
import type { Queue } from "../queue-entries-and-outcomes.ts";
import type { RunEvent } from "../run-log.types.ts";

export type NoteWrite = Readonly<{ queue: Queue; key: string; note: string | null; isOwn: (text: string | undefined) => boolean }>;

/** A move of a pull request's recorded head from one outcome to another. */
export type OutcomeHeadsMove = { from: string; to: string };

/** The heads of pull requests read when a run is checked, and when. */
export type PullHeadsAt = { heads: Readonly<Record<string, PullHead>>; now?: number };

/** A note the board writes over a run, and when. */
export type NoteAt = { note: string | null; now?: number };

/** A note the board writes over a handed-back run, whether a text is a note of its kind, and when. */
export type HandedBackNoteAt = { note: string | null; isOwn: (text: string | undefined) => boolean; now?: number };

/** The verdict event of a pull request. */
export type VerdictEvent = Extract<RunEvent, { kind: "verdict" }>;
