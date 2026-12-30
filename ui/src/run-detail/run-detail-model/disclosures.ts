import { diffLines, learnsFrom, ticketChangeOf } from "../../../../src/ticket-mode/board-view/run-view/ticket-change.ts";
import type { NoteContext, RunEntry } from "../../runs/index.types.ts";
import { noteLines } from "../../runs/runs-model.ts";
import type { Disclosures, Proposal, TicketChange } from "./disclosures.types.ts";

/**
 * The text of a title and a description as `ui.html` shows a ticket's text: the title, a blank line, the description.
 * @param title the ticket's title
 * @param description the ticket's description
 */
const ticketText = (title: string, description: string): string => `${title}\n\n${description}`;

/**
 * What `ui.html` shows of a run beyond the callout: what changed in its ticket's text, the pull requests its planner learns from, the proposed edit's text, and every line of its note. The
 * Runs page clamps the note to two lines with the whole only in a tooltip, so the full text is here, where a keyboard and a screen reader reach it. PURE.
 * @param entry the run whose disclosures are drawn
 * @param context the context the run's note is read in
 */
export const disclosuresOf = (entry: RunEntry, context: NoteContext): Disclosures => ({
  changed: changeOf(entry), learns: learnsFrom(entry), proposal: proposalOf(entry), noted: noteLines(entry, context),
});

function changeOf(entry: RunEntry): TicketChange | null {
  const change = ticketChangeOf(entry);
  if (change === null) return null;
  return { summary: change.line, heading: `What changed in ${entry.ticket.key}`, lines: diffLines(change.change.from, change.change.to) };
}

function proposalOf(entry: RunEntry): Proposal | null {
  const outcome = entry.outcome;
  const edit = outcome !== undefined && "edit" in outcome ? outcome.edit : undefined;
  if (edit === undefined) return null;
  const now = edit.base ?? { title: "", description: "" };
  return { summary: `Proposed edit to the ticket: ${edit.why}`, now: ticketText(now.title, now.description), proposed: ticketText(edit.title ?? now.title, edit.description ?? now.description) };
}
