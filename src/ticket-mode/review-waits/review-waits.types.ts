/** The shapes of the judgement of whether a run's declared wait holds off the limit on a standing review (HEY-495). Types only. */
import type { WorkingNote } from "../queue/queue-entries-and-outcomes/run-outcome.types.ts";

/** What the judgement reads of a run's `working` note. */
export type DeclaredNote = Pick<WorkingNote, "until" | "woke" | "waits" | "waitingOn">;

/** A wait that holds off the limit: when it ends, and what it names, in words. */
export type DeclaredWait = Readonly<{ until: number; names: string }>;

/**
 * What the board recorded of the waits a run declared over one standing review, on the pull request's `head`: the latest `until`, how many times it moved later,
 * and when the count began, after which a reply starts it over.
 */
export type ReviewWait = Readonly<{ head: string; until: number; moves: number; since: number }>;

/** A wait as it is counted: the head the review stands on, and the wait's end. */
export type CountedWait = Readonly<{ head: string; until: number }>;

/** A wait counted against what was recorded: whether the run may still move it, and the record to keep. A refused wait keeps the record it had. */
export type Counted = Readonly<{ allowed: boolean; record: ReviewWait }>;
