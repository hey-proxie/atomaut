/**
 * The tickets a new-ticket run may file: the filing tools each tracker declares, the ones the board granted the run, and the record of the tickets it created.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { TrackerWriting } from "../../plugins/contracts/tracker-records.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import type { CreatedTicket } from "../run-filing/writer.types.ts";
import { CREATED_FILE, createdLine, UNREAD_CREATION_LINE } from "../run-filing/writer/created-tickets.ts";
import { WRITER_FILE } from "../worker-files/worker-files.ts";
import type { MarkReader, WriterMark } from "./created-tickets.types.ts";
import { firstLine } from "./refusal.ts";

/**
 * What each tracker plugin of the registry declares a new-ticket run files with (`TrackerWriting`, tracker contract 1.1): read from the plugins' manifests and not from their
 * code, because this hook is a process started for every tool call and must not import a plugin to answer one. Every plugin's, not the enabled one's: a tool that files a ticket in
 * any known tracker is refused to a build worker, whichever tracker the host runs.
 * @param catalog the plugin registry to read, the default one when absent
 */
export const trackerWritings = (catalog = defaultCatalog()): readonly TrackerWriting[] => catalog.plugins.flatMap(({ concern, tooling }) => (concern === "tracker" && tooling.writer !== undefined ? [tooling.writer] : []));

/**
 * The tools a new-ticket run may be granted: each tracker's create tool and attach tools.
 * @param writings the filing contracts of the trackers
 */
const grantable = (writings: readonly TrackerWriting[]): string[] => writings.flatMap(({ createTool, attachTools }) => [createTool, ...attachTools]);
/** Appends `ticket`, or the line of one whose key could not be read, to the record in `ticketDirectory`: null, or why it could not be written. */
export function appendCreated(ticketDirectory: string, ticket: CreatedTicket | null): string | null {
  try {
    appendFileSync(join(ticketDirectory, CREATED_FILE), ticket === null ? UNREAD_CREATION_LINE : createdLine(ticket.identifier, ticket.id));
    return null;
  } catch (error) {
    return `${ticket?.identifier ?? "a ticket"} was created, but ${CREATED_FILE} cannot be written (${firstLine(error)}), so the board cannot show it`;
  }
}
/** The refusal of a creation whose `response` names no key: it quotes the start of it, so the run's log shows the shape that could not be read. */
export function unreadCreation(response: unknown): string {
  const answer = (JSON.stringify(response) ?? "").slice(0, UNREAD_ANSWER_CHARS);
  return `the ticket was created, but its key is not in the result, so it is not recorded and this run may create no more: look it up in the tracker, and do not create it again. The result begins: ${answer}`;
}
/** How much of a creation's answer {@link unreadCreation} quotes. */
const UNREAD_ANSWER_CHARS = 300;
/**
 * The filing tools the board granted a new-ticket run, from its mark beside the outcome file: none where the mark names none or cannot be read. PURE over `read`.
 * The registry is read only for a run whose mark names tools, so every other tool call costs the hook nothing of it.
 * @param ticketDirectory the run's ticket folder
 * @param read reads the text of the mark at a path
 * @param writings the filing contracts of the trackers, the registry's by default
 */
export function writerGrants(ticketDirectory: string, read: MarkReader = (p) => readFileSync(p, "utf8"), writings?: readonly TrackerWriting[]): string[] {
  try {
    const mark = JSON.parse(read(join(ticketDirectory, WRITER_FILE))) as WriterMark;
    return grantedBy(mark, writings);
  } catch {
    return [];
  }
}

function grantedBy(mark: WriterMark, writings: readonly TrackerWriting[] | undefined): string[] {
  const { tools } = mark;
  const granted = Array.isArray(tools) && tools.length > 0 ? grantable(writings ?? trackerWritings()) : [];
  return Array.isArray(tools) ? tools.filter((tool): tool is string => granted.includes(tool as string)) : [];
}
