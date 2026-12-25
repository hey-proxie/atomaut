import { diffText } from "../brief-text/brief-ticket-text.ts";
import { withoutBoardRecords } from "../decisions/board-records.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/**
 * The file a live run is told of a change in: the new description, when it was last updated, and the lines that differ. PURE.
 * @param from the text the worker was briefed with
 * @param to the ticket as it reads now
 * @param records the board's own entries, which the lines that differ leave out
 */
export function changeFile(from: TicketRead, to: TicketRead, records: readonly string[]): string {
  const updated = to.updatedAt === null ? "" : `The ticket was last updated ${to.updatedAt}.\n\n`;
  return `# The ticket changed

${updated}These lines of the description differ from the text you were briefed with:

${diffText(withoutBoardRecords(from.description, records), withoutBoardRecords(to.description, records))}

## The description now

${to.description.trim() || "(no description)"}
`;
}

/**
 * The message a live worker is sent when its ticket changed: short, naming the file that holds the new text and the lines that differ.
 * @param path the file that holds the new text and the lines that differ
 */
export function changeMessage(path: string): string {
  return `the ticket's description changed while you work; read ${path}, carry on against the new text, and say in your next outcome what the change meant for your work`;
}
