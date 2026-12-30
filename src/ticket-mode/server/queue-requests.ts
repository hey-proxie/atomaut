/**
 * The POST routes that queue tickets: the keys a person names, and a parent's open sub-issues queued in its place (A11-76).
 */
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import { type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { childOrder } from "../queue/queue-entries-and-outcomes/child-order.ts";
import type { QueuedOrigin } from "../queue/run-log.types.ts";
import { queueView } from "../queue-view/queue-view.ts";
import { clearRemovals } from "../removals/removals.ts";
import type { Board } from "./board-types.types.ts";
import type { ChildTickets, QueueChildrenView, QueueRequestView } from "./queue-requests.types.ts";
import { checkedForQueue, queuedTicket, refuseTaken } from "./queue-taken.ts";
import { validRunChoice } from "./saved-choice.ts";

/**
 * The queue's tickets: checked as the board checks them wherever it queues, then queued again on the request's choice, and answered as the queue's view with each ticket's choice.
 * A body with `by: "operator"` is the operator run's (HEY-324): the runs it adds are logged as queued by the board.
 *
 * @param board the board the tickets are queued on
 * @param body the request as the route was sent it
 */
export async function queueRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { queueTickets } = board;
  const choice = validRunChoice(body);
  const keys = Array.isArray(body.keys) ? body.keys.map(String) : [];
  const taken = await checkedForQueue(board, keys);
  if (taken.refusal !== null) return [taken.refusal.status, { error: taken.refusal.error }];
  const origin: QueuedOrigin | undefined = body.by === "operator" ? { by: "board", reason: "operator" } : undefined;
  const choices = queueTickets(taken.tickets, choice, { plan: body.plan === true, again: true, keepExisting: body.keepExisting === true, origin });
  if (origin === undefined) clearRemovalsOfQueued(board, taken.tickets);
  const view: QueueRequestView = { ...queueView(board), choices };
  return [200, view];
}

/** A person queued `tickets`, so `store` keeps no removal of one of them that is now on the board (HEY-574). */
function clearRemovalsOfQueued({ store }: Board, tickets: readonly Ticket[]): void {
  const queue = store.get();
  const onBoard = new Set(queue.entries.map(({ ticket }) => ticket.key));
  store.set(clearRemovals(queue, tickets.map(({ key }) => key).filter((key) => onBoard.has(key))));
}

/** The keys that are or have been on the board of `queue`: queued or running now, or with a run log. PURE. */
export const keysOnBoard = (queue: Queue): ReadonlySet<string> => new Set([...queue.entries.map(({ ticket }) => ticket.key), ...Object.keys(queue.runLog ?? {})]);

/**
 * A parent is never queued itself (`queue.ts`'s `refuseParents`): this queues its open sub-issues in its place (A11-76). The parent is read afresh, so a sub-issue finished since the
 * list was read is not queued; one the list holds is not read again. The order is the tracker's blocking relations among them where it can say, or identifier order, which the answer's
 * note then names. A sub-issue that is itself a parent is left out, and named: its own row offers its children. One already on the queue keeps its place.
 *
 * @param board the board the sub-issues are queued on
 * @param body the request as the route was sent it
 */
export async function queueChildrenRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { queueTickets } = board;
  const choice = validRunChoice(body);
  const key = String(body.key ?? "");
  const { tickets, nested, note } = await subIssueTickets(board, key, await openChildren(board, key));
  const taken = await refuseTaken(board, tickets);
  if (taken.refusal !== null) return [taken.refusal.status, { error: taken.refusal.error }];
  queueTickets(taken.tickets, choice, { plan: body.plan === true });
  clearRemovalsOfQueued(board, taken.tickets);
  const view: QueueChildrenView = { queue: queueView(board), keys: taken.tickets.map((ticket) => ticket.key), note: childrenNote(note, nested) };
  return [200, view];
}

/**
 * The parent's open sub-issues, as the tracker reads them now: a ticket the tracker has none of, and one with no open sub-issue, throw as the route says.
 *
 * @param board the board the tracker is read through
 * @param key the parent's key
 */
async function openChildren(board: Board, key: string): Promise<readonly string[]> {
  const parent = await board.source.read(key);
  if (parent === null) throw new Error(`no ticket ${key}`);
  const children = parent.children ?? [];
  if (children.length === 0) throw new Error(`${key} has no open sub-issues: queue it as it is`);
  return children;
}

/**
 * The parent's open sub-issues read as tickets, in the order the tracker's blocking relations give them, with the ones that are themselves parents named: their own rows offer their children.
 *
 * @param board the board the tracker is read through
 * @param key the parent's key
 * @param children the parent's open sub-issue keys
 */
async function subIssueTickets(board: Board, key: string, children: readonly string[]): Promise<ChildTickets> {
  const { source } = board;
  const order = childOrder(children, source.blockers ? await source.blockers(children) : null);
  const read: Ticket[] = [];
  for (const child of order.keys) read.push(await queuedTicket(board, child, key));
  const nested = read.filter((ticket) => (ticket.children?.length ?? 0) > 0).map((ticket) => ticket.key);
  return { tickets: read.filter((ticket) => !nested.includes(ticket.key)), nested, note: order.note };
}

/**
 * The answer's note: the tracker's note on the order, and the parents left out of the queue and why, joined, or null when there is neither.
 *
 * @param note the tracker's note on the order
 * @param nested the sub-issues that are themselves parents
 */
function childrenNote(note: string | null, nested: readonly string[]): string | null {
  const left = nested.length === 0 ? null : `${nested.join(", ")} ${nested.length === 1 ? "is itself a parent" : "are themselves parents"}, so not queued: queue ${nested.length === 1 ? "its" : "their"} children from ${nested.length === 1 ? "its" : "their"} own row`;
  return [note, left].filter((part) => part !== null).join("; ") || null;
}
