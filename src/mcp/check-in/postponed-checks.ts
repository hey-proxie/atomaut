// @ts-check
/** `check_in`'s part for the After-merge checks a `read-again` postponed (HEY-469): one line each, with what it waits for. PURE. */
import { MAX_READS_AGAIN } from "../../ticket-mode/after-merge/due/read-again.ts";
import { waitWords } from "../../ticket-mode/after-merge/due/wait-event.ts";
import type { PostponedCheck } from "../../ticket-mode/after-merge/route.types.ts";
import { fitLines, oneLine } from "../cap.ts";

/** The most bytes the section takes. */
const LIST_BYTES = 1536;
const WHY_CHARS = 160;

const minuteOf = (at: number): string => `${new Date(at).toISOString().slice(0, 16)}Z`;

/** The section for `checks`, or nothing when there are none or the board sends no list. */
export const postponedPart = (checks: readonly PostponedCheck[] = []): string[] =>
  checks.length === 0 ? [] : [fitLines("Postponed After-merge checks:", checks.map(postponedLine), { limit: LIST_BYTES })];

function postponedLine({ id, dueAt, times, why, waitsFor }: PostponedCheck): string {
  const wait = waitsFor === undefined ? `waits until ${minuteOf(dueAt)}` : `waits for ${waitWords(waitsFor)}, read again by ${minuteOf(dueAt)} at the latest`;
  return `${id} postponed: ${wait} (read again ${times} of ${MAX_READS_AGAIN}): ${oneLine(why, WHY_CHARS)}`;
}
