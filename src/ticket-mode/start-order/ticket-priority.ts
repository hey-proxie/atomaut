// @ts-check
/**
 * module: a run follows the priority its ticket has in the tracker now (HEY-312) -- PURE
 *
 * A QUEUED RUN CARRIES A COPY OF ITS TICKET, taken when it was queued, and the start order, the kept slot and the place `board_status` gives all read the priority from that copy. The board's refresh reads each ticket again, and this moves
 * the copy's priority on. No other field of the copy changes, and the wait does not start again.
 */
import type { TicketText } from "../../plugins/contracts/tracker-records.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { priorityRank } from "./order.ts";
import type { PriorityChange, PriorityResult } from "./ticket-priority.types.ts";

/**
 * `queue` with each run moved to the priority `texts` gives its ticket, and the changes made. A run whose ticket is not in `texts`, or is given no priority, keeps its own. The same queue object when nothing changed. PURE.
 */
export function withTicketPriorities(queue: Queue, texts: ReadonlyMap<string, TicketText>): PriorityResult {
  const changes: PriorityChange[] = [];
  const entries = queue.entries.map((entry): Entry => {
    const { key, priority: from } = entry.ticket;
    const to = texts.get(key)?.priority;
    if (to === undefined || priorityRank(to) === priorityRank(from)) return entry;
    changes.push({ key, from, to });
    return { ...entry, ticket: { ...entry.ticket, priority: to } };
  });
  return { queue: changes.length === 0 ? queue : { ...queue, entries }, changes };
}
