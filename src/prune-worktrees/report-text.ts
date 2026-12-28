/**
 * The text the prune prints: the dry-run listing and the applied report, each line naming what held, cleared or removed a worktree.
 */
import { RECORDS_DIR } from "../lib/git/worktree-records.ts";
import type { PruneReport, ReportedWorktree } from "./index.types.ts";
import { ACTIVITY_WINDOW_MS } from "./prune-limits.ts";

/**
 * What `main()` prints on a dry run. WOULD REMOVE versus REMOVED, never the same word. A listing that says "removed" is indistinguishable
 * from a run that removed, and the whole purpose of the dry run is that a session can read the list one cycle before its directory disappears.
 *
 * @param report the run's report
 */
export function formatDryRunReport(report: PruneReport) {
  return reportText(report, "WOULD take away", `WOULD REMOVE ${report.removed.length} worktree(s) -- nothing has been removed; pass --apply to `
    + "remove them, and announce the list one cycle first so no session loses its working directory:");
}

/**
 * The report's lines after the header that says what the run did.
 * Paths the prune clears itself are named here, because a delete nobody can see in the log is the shape this file exists to end.
 *
 * @param report the run's report
 * @param taking what the run did, or would do, with a registration whose folder is gone
 * @param header the line that opens the report
 */
function reportText(report: PruneReport, taking: string, header: string) {
  const lines = [header];
  for (const removal of report.removed) lines.push(removedLine(removal));
  pushGone(lines, report, taking);
  pushHeld(lines, report.held);
  pushRecords(lines, report.records);
  pushUnexamined(lines, report.unexamined);
  pushVerdicts(lines, report);
  if (report.skippedPrimary) lines.push(`primary checkout, never touched: ${report.skippedPrimary}`);
  return lines.join("\n");
}

/**
 * What `main()` prints. EXPORTED for #1373's test: a fixture cannot be made to look inactive through argv,
 * because the CLI's own `git status` rewrites the index `recentGitActivity` dates it by.
 *
 * @param report the run's report
 */
export function formatAppliedReport(report: PruneReport) {
  return reportText(report, "took away", `removed ${report.removed.length} worktree(s):`);
}

function removedLine(removal: ReportedWorktree): string {
  const cleared = removal.cleared !== undefined && removal.cleared.length > 0
    ? `  [cleared, ignored by the primary checkout: ${removal.cleared.join(", ")}]` : "";
  const recovered = removal.recovery === undefined ? "" : `  [${removal.recovery}]`;
  return `  ${removal.path}  (${removal.branch ?? "detached"})${cleared}${recovered}`;
}

function pushGone(lines: string[], { gone, goneKept }: PruneReport, taking: string): void {
  if (gone.length > 0) lines.push(`${taking} the registration of ${gone.length} worktree(s) whose folder is gone:`);
  for (const tree of gone) {
    const pin = tree.salvaged === undefined ? "" : `  [pinned at ${tree.salvaged.join(", ")}]`;
    lines.push(`  ${tree.path}  (${tree.branch ?? "detached"})${pin}`);
  }
  pushSection(lines, goneKept, `kept the registration of ${goneKept.length} worktree(s) whose folder is gone -- not taken away:`);
}

function pushHeld(lines: string[], held: PruneReport["held"]): void {
  if (held.length === 0) {
    return;
  }

  lines.push(`refused ${held.length} HELD worktree(s) -- each line says what holds it; nothing removed:`);
  for (const r of held) lines.push(`  ${r.path}  (${r.branch ?? "detached"}): ${r.reason}`);
}

function pushRecords(lines: string[], records: PruneReport["records"]): void {
  if (records.length === 0) {
    return;
  }

  lines.push(`refused ${records.length} worktree(s) holding ${RECORDS_DIR}/ records not verified in the `
    + "primary checkout (#1373) -- nothing removed:");
  for (const r of records) lines.push(`  ${r.path}  (${r.branch ?? "detached"}): ${r.reason}`);
}

function pushUnexamined(lines: string[], unexamined: number): void {
  if (unexamined > 0) lines.push(`stopped at the per-run removal limit (#3850): ${unexamined} worktree(s) not `
    + "examined this run, left for the next one -- a backlog drains over several runs, never in one burst");
}

function pushVerdicts(lines: string[], report: PruneReport): void {
  pushSection(lines, report.dirty, `refused ${report.dirty.length} DIRTY worktree(s) -- uncommitted or unmerged work, named, nothing removed:`);
  pushSection(lines, report.active, activeHeader(report.active.length));
  pushSection(lines, report.inconclusive, inconclusiveHeader(report.inconclusive.length));
  pushSection(lines, report.cherryPicked, cherryPickedHeader(report.cherryPicked.length));
}

function activeHeader(count: number): string {
  return `${count} ACTIVE worktree(s) -- merged and clean, but git activity inside the last `
    + `${Math.round(ACTIVITY_WINDOW_MS / 60_000)} minute(s); a session may be mid-command, nothing removed:`;
}

function inconclusiveHeader(count: number): string {
  return `${count} INCONCLUSIVE worktree(s) -- merge, clean or activity status could not `
    + `be determined; never guessed at, nothing removed:`;
}

function cherryPickedHeader(count: number): string {
  return `${count} CHERRY-PICKED worktree(s) -- content already on main under different `
    + `commits, not a literal ancestor; a human decides, nothing removed:`;
}

/**
 * Appends a header plus one indented line per entry, and nothing at all when `entries` is empty.
 *
 * @param lines the report's lines, added to in place
 * @param entries the worktrees to list
 * @param header the line that introduces them
 */
function pushSection(lines: string[], entries: ReportedWorktree[], header: string) {
  if (entries.length === 0) return;
  lines.push(header);
  for (const entry of entries) lines.push(`  ${entry.path}  (${entry.branch ?? "detached"})${entry.reason === undefined ? "" : `: ${entry.reason}`}`);
}
