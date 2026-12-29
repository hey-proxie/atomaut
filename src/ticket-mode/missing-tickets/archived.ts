// @ts-check
/** The one rule for a write the tracker refuses because its ticket is archived (HEY-555): it is final and no fault, so it is not tried again, is said once, and what comes after it goes on. Core knows it by the marker alone, never by the message. */
import { levelLine } from "../../lib/text/level-line.ts";
import type { TicketArchived } from "../../plugins/contracts/tracker-records.types.ts";
import type { Post, Say, TicketArchivedFlag } from "./archived.types.ts";

/** Whether `error` carries the tracker's marker of an archived ticket (tracker contract, `TicketArchived`). PURE. */
export const isTicketArchived = (error: unknown): error is TicketArchived => Error.isError(error) && (error as TicketArchivedFlag).ticketArchived === true;

/**
 * Run `post`, a comment on the ticket `key`. One refused because the ticket is archived is said on `say` and returns as if posted; every other failure is thrown as `post` threw it.
 * @param key the ticket's key
 * @param post posts the comment
 * @param say where the line is said
 */
export async function postUnlessArchived(key: string, post: Post, say: Say): Promise<void> {
  try {
    await post();
  } catch (error) {
    if (!isTicketArchived(error)) throw error;
    say(levelLine(`${key}: the ticket is archived and takes no comment, so none was posted`, "info"));
  }
}
