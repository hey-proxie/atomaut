/**
 * What one run reports and the text the janitor prints for it: the dry run's list of what it would remove, and the applied run's list of what it removed, each with every refusal and its reason.
 */
import { levelLine } from "../lib/text/level-line.ts";
import type { FailedRemoval, PruneReport, Verdict } from "./index.types.ts";
import type { RefusalOutcome, RefusalPrint, RefusalSplit } from "./report-text.types.ts";
import { ACTIVITY_WINDOW_MS, MAX_EXAMINED_PER_RUN, MAX_REMOVALS_PER_RUN, MAX_RUN_MS, MS_PER_HOUR } from "./run-options.ts";


/** How many refusals of the fixture family are printed one by one; the rest are tallied by reason (a run can refuse thousands). */
const FIXTURE_REFUSALS_PRINTED = 10;

/** How many of the compile cache's failed removals are printed with their reason; the count line says how many there were. */
const COMPILE_CACHE_FAILURES_PRINTED = 10;

/**
 * The report an applied run prints: what it removed, and what it did not.
 * @param report the run's report
 */
export function formatAppliedReport(report: PruneReport): string {
  return [`tmp-entries: ${report.tmpEntries}`, appliedBody(report), ...compileCacheLines(report)].join("\n");
}

/**
 * The applied run's body, which says what was removed and never that a dry run would remove it.
 * @param report the run's report
 */
function appliedBody(report: PruneReport): string {
  if (report.candidates === 0) {
    return "nothing to remove: 0 classified path(s) found -- nothing was removed";
  }
  return reportLines(report, `removed ${report.removed.length} of ${report.examined} classified path(s):`).join("\n");
}

/**
 * The lines both bodies share after their header, in the order every report prints them.
 * A total is never checked against a population that moves between runs, so each path is printed with its reason.
 * @param report the run's report
 * @param header the line that opens the list
 */
function reportLines(report: PruneReport, header: string): string[] {
  const lines = [header];
  for (const entry of report.removable) lines.push(levelLine(`  ${entry.path}  [${entry.family}] -- ${entry.reason}`, "info"));
  lines.push(...partialLines(report.partial), ...failedLines(report.failed), `refused ${report.refused.length} path(s), each with its reason -- nothing here was removed:`, ...refusalLines(report.refused), ...deferredLines(report));
  return lines;
}

/** What was done to the `compileCache`, whatever else the run classified; nothing when the run did not walk it. */
function compileCacheLines({ compileCache }: PruneReport): string[] {
  if (compileCache === undefined) return [];
  const { dryRun, read, removed, failed } = compileCache;
  const line = `compile-cache: ${read} entries read, ${removed} ${dryRun ? "would be removed" : "removed"} (last written over ${(ACTIVITY_WINDOW_MS / MS_PER_HOUR).toFixed(1)}h ago), ${failed.length} failed`;
  return [levelLine(line, "info"), ...failed.slice(0, COMPILE_CACHE_FAILURES_PRINTED).map((entry) => levelLine(`  ${entry.path} -- ${entry.reason}`, "error"))];
}

function partialLines(partial: string[]): string[] {
  const lines: string[] = [];
  if (partial.length > 0) {
    lines.push(`${partial.length} tree(s) stopped at the run's budget and are partly removed; the next run finishes them:`);
    for (const path of partial) lines.push(levelLine(`  ${path}`, "info"));
  }
  return lines;
}

function failedLines(failed: FailedRemoval[]): string[] {
  const lines: string[] = [];
  if (failed.length > 0) {
    lines.push(levelLine(`${failed.length} path(s) could NOT be removed and are still there:`, "error"));
    for (const entry of failed) lines.push(levelLine(`  ${entry.path} -- ${entry.reason}`, "error"));
  }
  return lines;
}

function deferredLines(report: PruneReport): string[] {
  const deferred = report.candidates - report.examined;
  return deferred > 0 ? [`${deferred} more classified path(s) were not looked at: one run is bounded (${MAX_REMOVALS_PER_RUN} removals, ${MAX_EXAMINED_PER_RUN} entries read, ${MAX_RUN_MS / 1000} s), and the next run takes them.`] : [];
}

/**
 * Every refusal with its reason, except that a fixture or aged refusal past the first few of its family is TALLIED BY REASON: a run over a busy `/tmp` refuses
 * thousands of young entries, and a thousand identical lines hide the one that is not. The tally still names the family, the reason and the count.
 * @param refused the refusals to print, each with its reason
 * @returns string[]
 */
function refusalLines(refused: Verdict[]): string[] {
  const { lines, tally } = splitRefusals(refused);
  for (const [key, count] of tally) {
    const [family, reason] = key.split("\0", 2);
    lines.push(levelLine(`  ...and ${count} more [${family}] -- ${reason}`, "info"));
  }
  return lines;
}

function splitRefusals(refused: Verdict[]): RefusalSplit {
  const lines: string[] = [];
  const tally: Map<string, number> = new Map();
  const printed: Map<string, number> = new Map();
  for (const entry of refused) {
    const outcome = refusalOutcome({ entry, printed });
    if ("counted" in outcome) tally.set(outcome.key, (tally.get(outcome.key) ?? 0) + 1);
    else lines.push(levelLine(outcome.line, "info"));
  }
  return { lines, tally };
}

function refusalOutcome({ entry, printed }: RefusalPrint): RefusalOutcome {
  if (isOverPrintLimit(entry, printed)) return { counted: true, key: `${entry.family}\0${entry.reason}` };
  return { line: `  ${entry.path}  [${entry.family}] -- ${entry.reason}` };
}

function isOverPrintLimit(entry: Verdict, printed: Map<string, number>): boolean {
  if (entry.family !== "fixture" && entry.family !== "aged") return false;
  const seen = printed.get(entry.family) ?? 0;
  if (seen >= FIXTURE_REFUSALS_PRINTED) return true;
  printed.set(entry.family, seen + 1);
  return false;
}

/**
 * What `main()` prints: the `tmp-entries:` reading, then the examined count, then every removal and every refusal WITH ITS REASON.
 *
 * THE EXAMINED COUNT IS WHAT MAKES A ZERO MEAN SOMETHING (#933). "0 removable of 1,306 examined" and "0
 * removable" are different claims, and only the first can be seen to be wrong: a sweep that walked
 * nothing reports the cleanest possible output and is indistinguishable from a clean host.
 *
 * REFUSALS ARE PRINTED, NOT COUNTED. The row this closes asks for anything a process holds open to be
 * "said as a refusal with a reason rather than silently skipped", and a refusal folded into a total is
 * exactly a silent skip wearing a number.
 *
 * @param report the run's report
 * @returns string
 *
 * The line `tmp-entries: <N>` comes first in EVERY report, nothing-to-remove included (#3868): a run that finds nothing is the one whose count is read hardest,
 * and the user journal of the janitor's unit is the only record of what `/tmp` held on a given day (#3849's done-when 2). It is the count at the START of
 * the run, so the next run reads what this one's removals left.
 */
export function formatDryRunReport(report: PruneReport): string {
  return [`tmp-entries: ${report.tmpEntries}`, dryRunBody(report), ...compileCacheLines(report)].join("\n");
}

/**
 * The dry run's body. WOULD REMOVE versus REMOVED, never the same word: a listing that says "removed" is indistinguishable
 * from a run that removed, and the dry run exists so a session can read the list one cycle before its scratchpad disappears.
 * @param report the run's report
 */
function dryRunBody(report: PruneReport): string {
  if (report.candidates === 0) {
    return "nothing to remove: 0 classified path(s) found (a dry run) -- nothing was removed";
  }
  return reportLines(report, `WOULD REMOVE ${report.removable.length} of ${report.examined} classified path(s) -- nothing has been `
    + "removed; pass --apply, and announce the list one cycle first so no session loses its scratchpad:").join("\n");
}
