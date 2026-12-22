// @ts-check
/**
 * Whether a ticket covers what the board is about to file (A11-554): a search of the tracker for an open ticket that names it, then for one closed in the last 7 days that does. A search that fails is an unknown, not a clear:
 * nothing is filed for it, and the next pass asks again.
 */
import { messageOf } from "../pool-state.ts";
import type { Ticket, TicketSource } from "../source.ts";
import type { ClosedAt } from "../tracker-upkeep/state.ts";
import { namesTarget } from "./detectors.ts";
import { WINDOW_MS } from "./ledger.ts";

/** What a search says of a target: a ticket covers it (`alike` when only its title is like it, `same-defect.ts`), none does, or the tracker could not be asked, which is an unknown and files nothing. */
export type Covering = Readonly<{ state: "covered"; key: string; alike?: true } | { state: "clear" } | { state: "unknown" }>;

/** What a search looks for: a text a ticket names whole, and which of the open tickets found is `alike` when none does. A plain text is looked for whole only. */
export type Sought = Readonly<{ text: string; alike?: (open: readonly Ticket[]) => string | null }>;

/** The tracker a pass searches, the pass's time (ms), and when each ticket the board archived lately had closed (HEY-293), which the tracker's closed list leaves out. */
export type Tracker = Readonly<{ source: TicketSource; at: number; recentlyArchived?: () => ClosedAt }>;

/**
 * Whether the text of `ticket` names `text` as a whole.
 * @param ticket the ticket as a search read it, with its title and description
 * @param text the target or title
 */
const namedIn = (ticket: Pick<Ticket, "title" | "description">, text: string): boolean => namesTarget(`${ticket.title}\n${ticket.description}`, text);

/**
 * What the tracker says of `sought`: a ticket that covers it, none, or (said through `say`) that it could not be asked.
 * @param tracker the tracker, which can search, and the pass's time
 * @param say where a line is said
 * @param sought the target or title, or it with what else counts as naming it
 */
export async function coveredBy(tracker: Tracker, say: (line: string) => void, sought: string | Sought): Promise<Covering> {
  const { text, alike = () => null } = typeof sought === "string" ? { text: sought } : sought;
  try {
    return await coveringTicket(tracker, { text, alike });
  } catch (err) {
    say(`board filing: the tracker could not be searched for ${JSON.stringify(text)}, so nothing is filed for it this pass: ${messageOf(err)}`);
    return { state: "unknown" };
  }
}

/**
 * The open ticket that names the text, else one that is alike, else one closed in the last 7 days that names it, else none. THROWS when the tracker cannot be asked.
 * @param tracker the tracker, which can search, and the pass's time
 * @param sought the target or title, and which open ticket is alike
 */
async function coveringTicket(tracker: Tracker, sought: Required<Sought>): Promise<Covering> {
  const { text, alike } = sought;
  const open = await tracker.source.search!(text);
  const naming = open.find((ticket) => namedIn(ticket, text));
  if (naming !== undefined) return { state: "covered", key: naming.key };
  const like = alike(open);
  if (like !== null) return { state: "covered", key: like, alike: true };
  const closed = await closedCovering(tracker, text);
  return closed === null ? { state: "clear" } : { state: "covered", key: closed };
}

/**
 * The key of a ticket closed in the last 7 days that names `text`, else null. A tracker that cannot list its closed tickets (`closedTickets`) cannot date a close, so none of its closed tickets covers `text`.
 * @param tracker the tracker, which can search, and the pass's time
 * @param text the target or title
 */
async function closedCovering(tracker: Tracker, text: string): Promise<string | null> {
  const { source, at, recentlyArchived = () => ({}) } = tracker;
  const closed = (await source.search!(text, { closed: true })).filter((ticket) => namedIn(ticket, text));
  if (closed.length === 0 || source.closedTickets === undefined) return null;
  const listed = (await source.closedTickets(at)).map(({ key, closedAt }) => [key, closedAt] as const);
  const all: readonly (readonly [string, number])[] = [...listed, ...Object.entries(recentlyArchived())];
  const recent = new Set(all.filter(([, closedAt]) => at - closedAt < WINDOW_MS).map(([key]) => key));
  return closed.find(({ key }) => recent.has(key))?.key ?? null;
}
