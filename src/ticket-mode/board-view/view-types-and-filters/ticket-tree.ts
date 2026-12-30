// @ts-check
/**
 * The Pick list's order and tree: its status groups, the tickets under their parents, and what a parent's checkbox picks.
 */
import type { ViewEntry } from "../view-entry-types.types.ts";
import type { ParentTickState, TicketNode, ViewTicket } from "../view-types-and-filters.types.ts";
import { isParentTicket } from "./pick-filters.ts";

/** The rank a priority sorts by: none (0) counts as 5, after the lowest priority (4). 
 * @param p the priority */
const rank = (p: number): number => (p === 0 ? 5 : p);

/**
 * The Pick list's order: the workflow's, then by priority (urgent first, none last).
 * @param first one ticket to compare
 * @param second the other ticket to compare
 */
const pickOrder = (first: ViewTicket, second: ViewTicket): number => {
  return first.statusOrder - second.statusOrder || rank(first.priority) - rank(second.priority);
};

/**
 * The tree's heads grouped by their own status, in the Pick list's order. A ticket under a head shows in the head's group, whatever its status.
 * @param tickets the tickets to group
 * @param parents the tickets that are not the person's, shown as context for the tickets under them
 */
export function groupByStatus<T extends ViewTicket>(tickets: readonly T[], parents: readonly T[] = []): [string, TicketNode<T>[]][] {
  const groups = new Map<string, TicketNode<T>[]>();
  for (const head of ticketTree(tickets, parents)) groups.set(head.ticket.status, [...(groups.get(head.ticket.status) ?? []), head]);
  return [...groups];
}

/**
 * The tickets as a tree, its heads in the Pick list's order. A ticket whose parent is shown sits under that parent, whatever its own status, so
 * an epic reads with its parts. `parents` are tickets that are not the person's, such as an epic someone else owns: one with a shown ticket
 * under it heads that ticket as a context node. Any other ticket is a head of its own.
 * @param tickets the tickets to arrange
 * @param parents the tickets that are not the person's, such as an epic someone else owns
 */
export function ticketTree<T extends ViewTicket>(tickets: readonly T[], parents: readonly T[] = []): TicketNode<T>[] {
  const sorted = tickets.toSorted(pickOrder);
  const shown = new Set(sorted.map((t) => t.key));
  const node = (ticket: T): TicketNode<T> => ({ ticket, children: sorted.filter((t) => t.parent === ticket.key).map(node) });
  const roots = sorted.filter((t) => !t.parent || !shown.has(t.parent));
  const context = parents.filter((p) => !shown.has(p.key))
    .map((p): TicketNode<T> => ({ ticket: p, context: true, children: roots.filter((t) => t.parent === p.key).map(node) }))
    .filter((n) => n.children.length > 0);
  const underContext = new Set(context.flatMap((n) => n.children.map((c) => c.ticket.key)));
  return [...context, ...roots.filter((t) => !underContext.has(t.key)).map(node)].toSorted((a, b) => pickOrder(a.ticket, b.ticket));
}

/**
 * The tickets a person can pick in a tree, in its order. Every parent is left out, the person's own and a context node alike, and the tickets
 * under it are in: an epic is not work for a worker, so picking a parent picks the tickets under it instead.
 * @param nodes the tree's nodes to list
 */
export const flatten = <T extends ViewTicket>(nodes: readonly TicketNode<T>[]): T[] =>
  nodes.flatMap((n) => (n.children.length > 0 ? flatten(n.children) : (n.context ? [] : [n.ticket])));

/**
 * How many tickets a tree holds, at any depth.
 * @param nodes the tree's nodes to count
 */
export const ticketCount = (nodes: readonly TicketNode[]): number => nodes.reduce((n, node) => n + 1 + ticketCount(node.children), 0);

/**
 * The key of every parent in a tree, at any depth, each before the parents under it.
 * @param nodes the tree's nodes to search
 */
export const parentKeys = (nodes: readonly TicketNode[]): string[] =>
  nodes.flatMap((n) => (n.children.length > 0 ? [n.ticket.key, ...parentKeys(n.children)] : []));

/**
 * A ticket can be selected when it is not on the queue already, is not a parent (the queue refuses one: `queue.ts`'s `refuseParents`), holds no open
 * decision (the queue refuses that too: `queue-entries-and-outcomes.ts`'s `refuseDecisions`), and is not taken by another instance (A11-144).
 * @param ticket the ticket to test
 * @param entries the queue entries it is checked against
 */
export const isSelectable = (ticket: ViewTicket, entries: readonly ViewEntry[]): boolean =>
  !isParentTicket(ticket) && ticket.needsDecision === undefined && ticket.taken === undefined && entries.every((entry) => entry.ticket.key !== ticket.key);

/**
 * A parent's checkbox: the keys of the tickets under it, at any depth, that can still be picked, ticked when every one is selected and part
 * ticked when only some are. A parent with none left to pick has an empty `keys`, and its checkbox is disabled.
 * @param node the parent's node in the tree
 * @param selected the keys the person has picked
 * @param entries the queue entries the tickets are checked against
 */
export function parentTick(node: TicketNode, selected: ReadonlySet<string>, entries: readonly ViewEntry[]): ParentTickState {
  const keys = flatten(node.children).filter((t) => isSelectable(t, entries)).map((t) => t.key);
  const picked = keys.filter((key) => selected.has(key)).length;
  return { keys, checked: keys.length > 0 && picked === keys.length, indeterminate: picked > 0 && picked < keys.length };
}
