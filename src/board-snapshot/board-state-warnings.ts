/**
 * What a board read reports on stderr and does not refuse: contradicting Statuses, and Status names the board does not offer.
 */

import { statusCensus, statusContradictions, vocabularyDrift } from "../board/board-status-health.ts";
import type { BoardItem } from "./touched-item-reading.types.ts";

export function reportContradictions(items: BoardItem[]): void {
  const { closedButLive, openButDone, closedUnboarded } = statusContradictions(items);
  if (closedButLive.length > 0 || openButDone.length > 0 || closedUnboarded.length > 0) {
    process.stderr.write(`board-snapshot: ${closedButLive.length} CLOSED row(s) advertise `
      + `a live Status, ${openButDone.length} OPEN row(s) advertise Done, and ${closedUnboarded.length} `
      + `CLOSED row(s) carry NO Status at all. A closed row at a live column is finished work a session `
      + `reading the board will take as available; a closed row with no Status is invisible to a check `
      + `that reads Statuses, which is why it is counted separately (#1228).\n`
      + `${statusCensus(items)}\n`);
  }
}

/**
 * Reports, never refuses, when the board cannot accept a name this code writes: a refusal would brick every claim and every filing until a human repaired the board, so the guard would be removed rather than obeyed. It is here rather than in the suite because CI's token cannot read the Project, and a check that cannot see its subject reports clean forever.
 *
 * @param offered the Status option names the board offers, or null when no page carried the field, which is reported apart from a drifted board
 */
export function reportVocabularyDrift(offered: string[] | null) {
  if (offered === null) {
    process.stderr.write(unreadOptionListNotice());
    return;
  }
  const { missing } = vocabularyDrift(offered);
  if (missing.length === 0) return;
  process.stderr.write(driftNotice(missing, offered));
}

function unreadOptionListNotice(): string {
  return "board-snapshot: the Status field's option list did not come back on any page, "
    + "so the vocabulary drift check DID NOT RUN (#1996). This is a short read, not a clean board.\n";
}

function driftNotice(missing: string[], offered: string[]): string {
  return `board-snapshot: the Project's Status field does NOT offer `
    + `${missing.map((m) => `"${m}"`).join(", ")}, which this code WRITES -- every such move is refused and `
    + `the row is left at whatever Status it had (#1996: measured 2026-09-22 with no "Done" on the board at `
    + `all, and 121 closed rows stranded at a live Status). The board offers: ${offered.join(", ")}. `
    + `Repair is on the BOARD -- add the option to the Status field -- not here.\n`;
}
