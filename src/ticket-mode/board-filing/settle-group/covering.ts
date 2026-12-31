// @ts-check
/**
 * Whether a ticket covers what the board is about to file (A11-554): a search of the tracker for an open ticket that names it, then for one closed in the last 7 days that does. A search that fails is an unknown, not a clear:
 * nothing is filed for it, and the next pass asks again.
 */
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { messageOf } from "../../pool/pool-state.ts";
import type { ClosedAt } from "../../tracker-upkeep/state.types.ts";
import { doesNameTarget } from "../detectors.ts";
import { WINDOW_MS } from "../ledger.ts";
import type { Covering, SayLine, Sought, Tracker } from "./covering.types.ts";

/**
 * Whether the text of `ticket` names `text` as a whole.
 * @param ticket the ticket as a search read it, with its title and description
 * @param text the target or title
 */
const isNamedIn = (ticket: Pick<Ticket, "title" | "description">, text: string): boolean => doesNameTarget(`${ticket.title}\n${ticket.description}`, text);

/**
 * What the tracker says of `sought`: a ticket that covers it, none, or (said through `say`) that it could not be asked.
 * @param tracker the tracker, which can search, and the pass's time
 * @param say where a line is said
 * @param sought the target or title, or it with what else counts as naming it
 */
export async function coveredBy(tracker: Tracker, say: SayLine, sought: string | Sought): Promise<Covering> {
  const asked = typeof sought === "string" ? { text: sought } : sought;
  try {
    return await coveringTicket(tracker, asked);
  } catch (error) {
    say(`board filing: the tracker could not be searched for ${JSON.stringify(asked.text)}, so nothing is filed for it this pass: ${messageOf(error)}`);
    return { state: "unknown" };
  }
}

/**
 * The open ticket that names the text, else one that is alike, else one closed in the last 7 days that names it, else none. THROWS when the tracker cannot be asked.
 * @param tracker the tracker, which can search, and the pass's time
 * @param sought the target or title, and which open ticket is alike
 */
async function coveringTicket(tracker: Tracker, sought: Sought): Promise<Covering> {
  const { text, alike = () => null } = sought;
  const open = await tracker.source.search(text, sought.alike === undefined ? {} : { alike: true });
  const naming = open.find((ticket) => isNamedIn(ticket, text));
  if (naming !== undefined) return { state: "covered", key: naming.key };
  const like = (await alike(open)) ?? (await foundAgain(tracker, sought.again));
  if (like !== null) return { state: "covered", key: like, alike: true };
  const closed = await closedCovering(tracker, text);
  return closed === null ? { state: "clear" } : { state: "covered", key: closed };
}

/**
 * The first ticket that says the same among those the tracker answers for each of the words `again` holds, in turn, or null: a ticket worded differently need not be among those a search of the title answers (HEY-628). THROWS when the tracker cannot be asked.
 * @param tracker the tracker, which can search, and the pass's time
 * @param again what is searched for, one at a time, and which of the open tickets found says the same
 */
async function foundAgain(tracker: Tracker, again: Sought["again"]): Promise<string | null> {
  if (again === undefined) return null;
  const { words, alike } = again;
  for (const each of words) {
    const key = await alike(await tracker.source.search(each, { alike: true }));
    if (key !== null) return key;
  }
  return null;
}

/**
 * The key of a ticket closed in the last 7 days that names `text`, else null. A tracker that cannot list its closed tickets (`closedTickets`) cannot date a close, so none of its closed tickets covers `text`.
 * @param tracker the tracker, which can search, and the pass's time
 * @param text the target or title
 */
async function closedCovering(tracker: Tracker, text: string): Promise<string | null> {
  const { source, at, recentlyArchived = (): ClosedAt => ({}) } = tracker;
  const found = await source.search(text, { closed: true });
  const closed = found.filter((ticket) => isNamedIn(ticket, text));
  if (closed.length === 0 || source.closedTickets === undefined) return null;
  const tickets = await source.closedTickets(at);
  const listed = tickets.map(({ key, closedAt }) => [key, closedAt] as const);
  const all = [...listed, ...Object.entries(recentlyArchived())];
  const recent = new Set(all.filter(([, closedAt]) => at - closedAt < WINDOW_MS).map(([key]) => key));
  return closed.find(({ key }) => recent.has(key))?.key ?? null;
}
