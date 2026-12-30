// @ts-check
/** A window that may have closed without a result: the watch is kept, or the check is handed to an agent; and how the evidence writes a time. */
import { windowEnd } from "../watch-model.ts";
import type { Step } from "../watch-model.types.ts";
import type { ClosingStep } from "./closing.types.ts";
import { windowWords } from "./spec-words.ts";

/**
 * A date as the evidence says it: the day and the minute, in UTC. PURE.
 * @param at the time, in epoch milliseconds
 */
export const stamp = (at: number): string => new Date(at).toISOString().slice(0, 16).replace("T", " ");

/**
 * The watch as it stands, or, once its window has closed without a result, the check handed to an agent: the board cannot say what it did not see.
 * A source the board could not read is never a clean window. The deadline is {@link windowEnd}, which for a `ci-total` watch is later than its
 * written length; `windowMs` only words the handoff. PURE.
 * @param closing what the step judges
 * @param closing.watch the windowed watch being judged
 * @param closing.windowMs the window's written length, in milliseconds
 * @param closing.now the clock, in epoch milliseconds
 * @param closing.why what the board could not read or see
 */
export function closedOrKept(closing: ClosingStep): Step {
  const { watch, windowMs, now, why } = closing;
  return now >= windowEnd(watch) ? { handoff: `the window of ${windowWords(windowMs)} closed and the board ${why}` } : { watch };
}
