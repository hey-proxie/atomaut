// @ts-check
/**
 * What the board knows of a held note before anyone judges it (HEY-675). PURE.
 */
import { mostSerious } from "../board-filing/drain-order.ts";
import type { Note } from "./triage.types.ts";

/** About how many notes one session judges: the helpers of 1 January 2027 had 47 each. */
export const NOTES_PER_SESSION = 47;

/**
 * Whether closing `note` wrongly could lose a defect: marked a defect or a silent failure, or not marked at all (`drain-order.ts` ranks such a one as a possible defect).
 */
export const isSerious = (note: Note): boolean => note.severity === undefined || mostSerious([note.severity, "follow-up"]) !== "follow-up";

/**
 * The title that stands for `note`: its first finding's.
 */
export const titleOf = (note: Note): string => note.members[0]?.title ?? note.id;

/**
 * The notes cut into the batches the sessions judge, in their order.
 * @param notes every note of the run, in the order they are judged
 * @param size the most one batch holds
 */
export function batchesOf(notes: readonly Note[], size: number = NOTES_PER_SESSION): Note[][] {
  return Array.from({ length: Math.ceil(notes.length / size) }, (_, at) => notes.slice(at * size, (at + 1) * size));
}
