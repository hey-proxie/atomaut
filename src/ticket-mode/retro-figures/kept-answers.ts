/**
 * The last answer the retro's news was worked out from (HEY-497), kept in memory for the board's figures: they take GitHub's part from it, and so ask the code host nothing of their own.
 */
import type { RetroAnswer } from "./figures.types.ts";

const ANSWERS = new Map<string, RetroAnswer>();

/** Keep `answer` as the last one of the state directory `stateDirectory`. */
export const keepAnswer = (stateDirectory: string, answer: RetroAnswer): void => { ANSWERS.set(stateDirectory, answer); };

/** The last answer kept for the state directory `stateDirectory`, or null before the first. */
export const keptAnswer = (stateDirectory: string): RetroAnswer | null => ANSWERS.get(stateDirectory) ?? null;
