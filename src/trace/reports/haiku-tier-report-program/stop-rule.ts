/**
 * The trial's stop rule: one verdict per condition.
 */

import type { StopRuleInput, TooFewInput,Verdict } from "../haiku-tier-report.types.ts";
import type { Summary } from "./summary.ts";
import { MIN_RATE_ROWS,PERCENT, rateText, summarise } from "./summary.ts";

export const WINDOW_HOURS = 72;

export const MIN_ROWS_IN_WINDOW = 4;

export const FIRST_PASS_GAP_POINTS = 20;

export const REJECTIONS_GAP_PER_PR = 0.5;

export const MAX_COMPACTIONS = 10;

export const MIN_SAVING_FRACTION = 0.4;

const MS_PER_HOUR = 3_600_000;

/** The stop rule applied: one verdict per condition, `tripped: null` where the figures cannot decide it yet. The `ceo` reads the report once, at 8 closed Haiku rows or 72 hours after the first Haiku worker starts, and applies it then.
 * @param options what the stop rule reads
 * @param options.haiku the measures of the Haiku rows
 * @param options.other the measures of the other rows closed in the window
 * @param options.closedInWindow how many Haiku rows closed in the window
 * @param options.started when the first Haiku worker started, or `null`
 * @param options.now the current time, in milliseconds
 */
export function stopRule({ haiku, other, closedInWindow, started, now }: StopRuleInput): Verdict[] {
  const haikuSummary = summarise(haiku);
  const otherSummary = summarise(other);
  return [firstPassVerdict(haikuSummary, otherSummary), rejectionsVerdict(haikuSummary, otherSummary), thrashVerdict(haikuSummary), savingVerdict(haikuSummary, otherSummary), tooFewVerdict({ closedInWindow, started, now })];
}

/** (e): fewer than MIN_ROWS_IN_WINDOW Haiku rows closed in the 72 hours; unreadable until the window has run.
 * @param options what the verdict reads
 * @param options.closedInWindow how many Haiku rows closed in the window
 * @param options.started when the first Haiku worker started, or `null`
 * @param options.now the current time, in milliseconds
 */
function tooFewVerdict({ closedInWindow, started, now }: TooFewInput): Verdict {
  if (started === null) return { id: "e", tripped: null, line: "(e) too few to read: no Haiku worker has started, so the clock is not running" };
  const isOpen = now < started + WINDOW_HOURS * MS_PER_HOUR;
  const shown = `${closedInWindow} Haiku rows closed since the first worker started ${new Date(started).toISOString()} (stop below ${MIN_ROWS_IN_WINDOW} after ${WINDOW_HOURS} hours)`;
  return { id: "e", tripped: isOpen ? null : closedInWindow < MIN_ROWS_IN_WINDOW, line: `(e) too few to read: ${shown}${isOpen ? " -- the window is still open" : ""}` };
}

/** (d): cost per closed row not at least MIN_SAVING_FRACTION below the others' median.
 * @param haiku the Haiku arm's summary
 * @param other the other rows' summary
 */
function savingVerdict(haiku: Summary, other: Summary): Verdict {
  const floor = (s: Summary): string => (s.floors > 0 ? ` (${s.floors} a floor: an unpriced turn)` : "");
  const shown = `Haiku median $${haiku.medianCostUsd?.toFixed(2) ?? "none"} (n=${haiku.nCost})${floor(haiku)}, others $${other.medianCostUsd?.toFixed(2) ?? "none"} (n=${other.nCost})${floor(other)}`;
  if (haiku.medianCostUsd === null || other.medianCostUsd === null) return { id: "d", tripped: null, line: `(d) cost per closed row: ${shown} -- not readable` };
  const saving = 1 - haiku.medianCostUsd / other.medianCostUsd;
  return { id: "d", tripped: saving < MIN_SAVING_FRACTION, line: `(d) cost per closed row: ${shown}; saving ${(saving * PERCENT).toFixed(0)}% (stop below ${MIN_SAVING_FRACTION * PERCENT}%)` };
}

/** (c): any Haiku worker compacting more than MAX_COMPACTIONS times, or any recorded turn above the prompt ceiling.
 * @param haiku the Haiku arm's summary
 */
function thrashVerdict(haiku: Summary): Verdict {
  const isTripped = haiku.mostCompactions > MAX_COMPACTIONS || haiku.oversize > 0;
  return { id: "c", tripped: isTripped, line: `(c) thrash or refusal: most compactions by one Haiku worker ${haiku.mostCompactions} (stop above ${MAX_COMPACTIONS}); `
    + `Haiku turns recorded above the prompt ceiling ${haiku.oversize} (stop above 0; a refused turn leaves no record, so this is a floor) (n=${haiku.n})` };
}

/** (b): rejections per pull request more than REJECTIONS_GAP_PER_PR above the others' mean.
 * @param haiku the Haiku arm's summary
 * @param other the other rows' summary
 */
function rejectionsVerdict(haiku: Summary, other: Summary): Verdict {
  const shown = `Haiku ${haiku.meanRejections?.toFixed(2) ?? "none"} per PR (n=${haiku.nMerged}), others ${other.meanRejections?.toFixed(2) ?? "none"} (n=${other.nMerged})`;
  if (haiku.meanRejections === null || other.meanRejections === null) return { id: "b", tripped: null, line: `(b) review rejections: ${shown} -- not readable` };
  const gap = haiku.meanRejections - other.meanRejections;
  return { id: "b", tripped: gap > REJECTIONS_GAP_PER_PR, line: `(b) review rejections: ${shown}; gap ${gap.toFixed(2)} (stop above ${REJECTIONS_GAP_PER_PR})` };
}

/** (a): the Haiku rate more than FIRST_PASS_GAP_POINTS below the others'. Decides only when BOTH are rates.
 * @param haiku the Haiku arm's summary
 * @param other the other rows' summary
 */
function firstPassVerdict(haiku: Summary, other: Summary): Verdict {
  const shown = `Haiku ${rateText(haiku.nMerged, haiku.firstPassRate ?? 0)}, others ${rateText(other.nMerged, other.firstPassRate ?? 0)}`;
  if (haiku.nMerged < MIN_RATE_ROWS || other.nMerged < MIN_RATE_ROWS) return { id: "a", tripped: null, line: `(a) first-pass merge: ${shown} -- not readable` };
  const gap = ((other.firstPassRate ?? 0) - (haiku.firstPassRate ?? 0)) * PERCENT;
  return { id: "a", tripped: gap > FIRST_PASS_GAP_POINTS, line: `(a) first-pass merge: ${shown}; gap ${gap.toFixed(0)} points (stop above ${FIRST_PASS_GAP_POINTS})` };
}
