/**
 * The report's lines for one arm: its summary, and one line per effort.
 */

import type { ClosedRow, Closers, RowMeasures } from "../haiku-tier-report.types.ts";
import { EFFORT_MIXED,EFFORT_UNKNOWN } from "./row-measures.ts";
import type { Summary } from "./summary.ts";
import { rateText, summarise } from "./summary.ts";

const EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh", "max"];

/** The closed rows that have no merged pull request for a reason the merge count cannot show: no closing pull request at all, and one whose repository could not be read.
 * @param rows the closed rows of one arm
 */
export function closersOf(rows: ClosedRow[]): Closers {
  return { noPr: rows.filter((row) => row.pr === null && !row.unresolved).length, unresolved: rows.filter((row) => row.unresolved).length };
}

/**
 * An unresolved row is NOT a row that did not merge: with any, "none merged" would say what was not measured.
 * @param summary the arm's summary
 * @param closers the arm's closed rows with no merged pull request, by reason
 * @param closers.noPr the closed rows with no closing pull request
 * @param closers.unresolved the closed rows whose repository could not be read
 */
export function groupLines(summary: Summary, closers: Closers): string[] {
  const none = closers.unresolved > 0 ? `none merged (${closers.unresolved} unresolved, so not a reading)` : "none merged";
  return [`  n=${summary.n} closed (${summary.nMerged} with a merged pull request, ${closers.noPr} with no closing pull request, ${closers.unresolved} unresolved)`,
    `  first-pass merge: ${summary.firstPassRate === null ? none : rateText(summary.nMerged, summary.firstPassRate)}`,
    `  review rejections per PR: ${summary.meanRejections === null ? none : `${summary.meanRejections.toFixed(2)} (n=${summary.nMerged})`}`,
    `  most compactions by one session: ${summary.mostCompactions}`,
    `  cost per closed row, median: ${summary.medianCostUsd === null ? "no turns held" : `$${summary.medianCostUsd.toFixed(2)} (n=${summary.nCost}${summary.floors > 0 ? `, ${summary.floors} a floor` : ""})`}`,
    `  turns per row, median (not a stop condition): ${summary.medianTurns ?? "no rows"} (n=${summary.n})`];
}

/** One line per effort the arm's rows ran at (its own figures, so "at low" and "at high" read apart), and each row's effort beside its number.
 * @param rows the arm's rows
 */
export function effortLines(rows: RowMeasures[]): string[] {
  if (rows.length === 0) return ["  effort: no rows"];
  const efforts = [...new Set(rows.map((row) => row.effort))].toSorted(byEffortOrder);
  const groups = efforts.map((effort) => effortLineOf(rows, effort));
  return ["  effort of each row's turns (a row whose turns name none is `unknown`, not `low`):", ...groups,
    `  per row: ${rows.toSorted((a, b) => a.number - b.number).map((row) => `#${row.number} ${row.effort}`).join(", ")}`];
}

function effortLineOf(rows: RowMeasures[], effort: string): string {
  const group = rows.filter((row) => row.effort === effort);
  const summary = summarise(group);
  return `  at ${effort}: ${group.length} rows; first-pass merge ${summary.firstPassRate === null ? "none merged" : rateText(summary.nMerged, summary.firstPassRate)}; `
    + `review rejections per PR ${summary.meanRejections === null ? "none merged" : `${summary.meanRejections.toFixed(2)} (n=${summary.nMerged})`}; `
    + `cost per row, median ${summary.medianCostUsd === null ? "no turns held" : `$${summary.medianCostUsd.toFixed(2)} (n=${summary.nCost})`}`;
}

/** `low` before `high`, an effort this report has no place for after them (alphabetically), then `mixed` and `unknown` last.
 * @param left the first effort to compare
 * @param right the second effort to compare
 */
function byEffortOrder(left: string, right: string): number {
  return effortRank(left) - effortRank(right) || left.localeCompare(right);
}

/** The place an effort has in the report: `low` before `high`, then any other named effort, then `mixed` and `unknown` last.
 * @param effort the effort to place
 */
function effortRank(effort: string): number {
  if (effort === EFFORT_UNKNOWN) return EFFORT_ORDER.length + 2;
  if (effort === EFFORT_MIXED) return EFFORT_ORDER.length + 1;
  const known = EFFORT_ORDER.indexOf(effort);
  return known === -1 ? EFFORT_ORDER.length : known;
}
