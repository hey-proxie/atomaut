// @ts-check
/**
 * Whether a ticket covers what the board is about to file (A11-554): a search of the tracker for an open ticket that names it, then for one closed in the last 7 days that does. A search that fails is an unknown, not a clear:
 * nothing is filed for it, and the next pass asks again.
 */
import { messageOf } from "../pool-state.ts";
import type { Ticket, TicketSource } from "../source.ts";
import { namesTarget } from "./detectors.ts";
import { WINDOW_MS } from "./ledger.ts";

/** What a search says of a target: a ticket covers it, none does, or the tracker could not be asked, which is an unknown and files nothing. */
export type Covering = Readonly<{ state: "covered"; key: string } | { state: "clear" } | { state: "unknown" }>;

/** The tracker a pass searches, and the pass's time (ms). */
export type Tracker = Readonly<{ source: TicketSource; at: number }>;

/**
 * Whether the text of `ticket` names `text` as a whole.
 * @param ticket the ticket as a search read it, with its title and description
 * @param text the target or title
 */
const namedIn = (ticket: Pick<Ticket, "title" | "description">, text: string): boolean => namesTarget(`${ticket.title}\n${ticket.description}`, text);

/**
 * What the tracker says of `text`: a ticket that covers it, none, or (said through `say`) that it could not be asked.
 * @param tracker the tracker, which can search, and the pass's time
 * @param say where a line is said
 * @param text the target or title
 */
export async function coveredBy(tracker: Tracker, say: (line: string) => void, text: string): Promise<Covering> {
  try {
    const key = await coveringTicket(tracker, text);
    return key === null ? { state: "clear" } : { state: "covered", key };
  } catch (err) {
    say(`board filing: the tracker could not be searched for ${JSON.stringify(text)}, so nothing is filed for it this pass: ${messageOf(err)}`);
    return { state: "unknown" };
  }
}

/**
 * The key of an open ticket that names `text`, else of one closed in the last 7 days that does, else null. THROWS when the tracker cannot be asked.
 * @param tracker the tracker, which can search, and the pass's time
 * @param text the target or title
 */
async function coveringTicket(tracker: Tracker, text: string): Promise<string | null> {
  const open = (await tracker.source.search!(text)).find((ticket) => namedIn(ticket, text));
  return open === undefined ? closedCovering(tracker, text) : open.key;
}

/**
 * The key of a ticket closed in the last 7 days that names `text`, else null. A tracker that cannot list its closed tickets (`closedTickets`) cannot date a close, so none of its closed tickets covers `text`.
 * @param tracker the tracker, which can search, and the pass's time
 * @param text the target or title
 */
async function closedCovering(tracker: Tracker, text: string): Promise<string | null> {
  const { source, at } = tracker;
  const closed = (await source.search!(text, { closed: true })).filter((ticket) => namedIn(ticket, text));
  if (closed.length === 0 || source.closedTickets === undefined) return null;
  const recent = new Set((await source.closedTickets(at)).filter(({ closedAt }) => at - closedAt < WINDOW_MS).map(({ key }) => key));
  return closed.find(({ key }) => recent.has(key))?.key ?? null;
}
