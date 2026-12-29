/**
 * The report's sections on the trackers beyond the home one.
 */

import type { IssueRow } from "../../board-data/issue-listing.types.ts";
import type { readOtherTrackers } from "../edition-facts.ts";
import type { ReportFacts } from "../edition-facts.types.ts";

/**
 * A row's name where two trackers' rows share one table: `agent-org#7` beside `#7`, because both trackers have a row 7.
 * @param key the tracker's key, empty for the home tracker
 * @param number the row's issue number
 */
export const trackerRowName = (key: string, number: number) => (key === "" ? `#${number}` : `${key}#${number}`);

/**
 * Rows carry the key form so a row 7 here is not the home tracker's. The queue flow and the milestone are the home tracker's alone: the flow reads that repository's label-event log, and a second tracker has no `v1` milestone to be late against.
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function otherTrackerSections(editionFacts: Partial<Pick<ReportFacts, "otherTrackers">>, lines: string[]) {
  const trackers = editionFacts.otherTrackers ?? [];
  for (const tracker of trackers) trackerSection(tracker, lines);
}

function trackerSection(tracker: ReturnType<typeof readOtherTrackers>[number], lines: string[]): void {
  lines.push("", `## Tracker${tracker.key === "" ? "" : ` \`${tracker.key}\``} (${tracker.repo})`);
  if (tracker.unread === undefined) {
    trackerRows(tracker, lines);
  } else {
    lines.push(`**NOT READ** — ${tracker.unread}. The rows of \`${tracker.repo}\` are absent from this edition, which is not the same as there being none.`);
  }
}

function trackerRows(tracker: ReturnType<typeof readOtherTrackers>[number], lines: string[]): void {
  const { open = [], ready = [], closed = [] } = tracker;
  lines.push(`**Ready ${ready.length}** · **Open ${open.length}** · **Closed in this window ${closed.length}**`);
  const link = (r: IssueRow) => `- [${trackerRowName(tracker.key, r.number)}](${r.url}) ${r.title}`;
  if (ready.length > 0) lines.push("", "Ready:", ...ready.map(link));
  if (closed.length > 0) lines.push("", "Closed:", ...closed.map(link));
}
