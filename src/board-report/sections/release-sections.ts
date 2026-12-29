/**
 * The report's sections on the release: the milestone, its blockers, and the issues closed.
 */

import type { milestone } from "../../board/board-data.ts";
import { daysUntil, MILESTONE } from "../../board/board-data.ts";
import type { ReportFacts } from "../edition-facts.types.ts";

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function release(editionFacts: Pick<ReportFacts, "ms">, lines: string[]) {
  const { ms } = editionFacts;
  lines.push("## Release");
  if (ms) {
    milestoneLines(ms, lines);
  } else {
    lines.push(`No milestone titled \`${MILESTONE}\` exists. That is a tracker fault, not a schedule one.`);
  }
  lines.push("");
}

function milestoneLines(ms: NonNullable<ReturnType<typeof milestone>>, lines: string[]): void {
  const daysOut = ms.due_on ? daysUntil(ms.due_on) : null;
  lines.push(`**${ms.title}** — due ${ms.due_on ? ms.due_on.slice(0, 10) : "no date set"}`
    + `${daysOut === null ? "" : ` (${daysOut} day${daysOut === 1 ? "" : "s"} out)`}, `
    + `**${ms.open_issues} open**, ${ms.closed_issues} closed.`, "", "Every move of that date is recorded on the milestone itself, naming what moved it and which "
    + "gate found it. If the date below has changed since the last report and the milestone carries no "
    + "reason, that is the defect — not the slip.");
}

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function blockerTable(editionFacts: Pick<ReportFacts, "blockers">, lines: string[]) {
  const { blockers } = editionFacts;
  lines.push("## Blockers");
  if (blockers.length === 0) {
    lines.push("None open on the milestone.");
  } else {
    lines.push(...blockerTableLines(blockers));
  }
  lines.push("");
}

function blockerTableLines(blockers: ReportFacts["blockers"]): string[] {
  const lines = ["| # | blocker | found by |", "|---|---|---|"];
  for (const blocker of blockers) {
    const by = blocker.labelNames.includes("gate-found") ? "a gate" : "inspection";
    lines.push(`| [#${blocker.number}](${blocker.url}) | ${blocker.title.replaceAll("|", String.raw`\|`)} | ${by} |`);
  }
  return lines;
}

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function issuesClosed(editionFacts: Pick<ReportFacts, "merges" | "closed">, lines: string[]) {
  const { merges, closed } = editionFacts;
  lines.push("## Issues closed");
  if (closed.length === 0) {
    lines.push(`None in this window. **That is a fact about the window, not about the work** — `
      + `${merges.length} merge${merges.length === 1 ? "" : "s"} landed in it.`);
  } else {
    for (const c of closed) lines.push(`- [#${c.number}](${c.url}) ${c.title}`);
  }
  lines.push("");
}
