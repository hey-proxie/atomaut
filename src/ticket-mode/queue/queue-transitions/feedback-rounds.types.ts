// @ts-check
import type { CheckHead } from "../../board-view/view-types-and-filters.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import type { RoundOptions } from "../rounds/queue-cap.types.ts";
import type { ConflictOn } from "../rounds/queue-conflict-rounds.types.ts";
import type { RoundCause } from "../run-log.types.ts";

/** What the board has answered the red checks of a run's pull requests at, by URL. */
export type CheckHeads = Readonly<Record<string, CheckHead>>;

/** A run that goes back on the queue for a round: the queue it goes on, the run, the feedback it answers, and the time and cause of the round. */
export type RoundAt = Readonly<{ queue: Queue; entry: Entry; feedback: string; now: number; cause: RoundCause }>;

/** A round given its feedback, the time it is made at, and the heads of the checks it answers and its options, where it has them. */
export type FeedbackRoundGiven = Readonly<{ feedback: string; now: number; heads?: CheckHeads; options?: RoundOptions }>;

/** A round's options, which may be absent. */
export type RoundOptionsGiven = Readonly<{ options: RoundOptions | undefined }>;

/** A hand-back to a person: the reason it was handed back, and the time. */
export type HandBackGiven = Readonly<{ handedBack: string; now: number }>;

/** A check round given the heads it answers, which are required, with its feedback, time and options. */
export type CheckRoundGiven = Readonly<{ feedback: string; now: number; heads: CheckHeads; options?: RoundOptions }>;

/** A conflict round's answer, which names what the conflict is on. */
export type ConflictOnGiven = Readonly<{ on: ConflictOn }>;

/** The fields a round may queue a run with, taken from the entry it returns to the queue. */
export type QueuedForGiven = Readonly<{ fields: Pick<Entry, "feedback" | "rounds" | "freeRounds" | "conflictRounds" | "conflictBase"> }>;

/** A conflict round given its feedback, time and what the conflict is on. */
export type ConflictRoundGiven = Readonly<{ feedback: string; now: number; on: ConflictOn }>;
