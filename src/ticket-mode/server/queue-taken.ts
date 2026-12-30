/**
 * The check a queue route makes before it queues tickets: each ticket is read as the tracker says it now, and refused when another instance holds it (A11-144, A11-168).
 */
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { childOrder } from "../queue/queue-entries-and-outcomes/child-order.ts";
import { hasRun } from "../read-routes/claims.ts";
import { isInWork, takenRefusal, takenState } from "../ticket-picking/pick-taken.ts";
import type { Board } from "./board-types.types.ts";
import type { AddFoundGiven, Found, Refusal, TakenBoard, TakenCheck, TicketCopyRead, TicketHolder } from "./queue-taken.types.ts";

/**
 * The 503 a queue route answers with when the tracker cannot say who holds a ticket.
 *
 * @param key the ticket whose holder could not be read
 * @param error the error the tracker failed with
 */
const unreadable = (key: string, error: unknown): Refusal => ({ status: 503, error: `could not ask the tracker who holds ${key}: ${String((error as Error)?.message ?? error)}` });

/** What a stopped request's queueing answers (A11-420): it queues nothing. */
export const STOPPED_BEFORE_QUEUEING = "the request was stopped on the board before its tickets were queued";

/**
 * The tickets `keys` name, read as a queue route reads them, and the refusal {@link refuseTaken} gives, if any: what `POST /api/queue` and a writer run's queueing (A11-420) check alike.
 *
 * A PARENT IS QUEUED AS ITS OPEN SUB-ISSUES, never itself (A11-76, `refuseParents`). A page whose list was read before a parent's sub-issues existed still offers the parent's
 * checkbox, so Select all sends it, and a writer run that files an epic hands its parent over with its children: refusing the whole batch for that one key queued nothing (A11-429).
 * Each parent is replaced by its open sub-issues in the order `POST /api/queue-children` gives them, a sub-issue that is itself a parent by its own, and a ticket named twice, by whatever keys the tracker knows it, is queued once.
 *
 * @param board the board whose tracker, store and known tickets are read
 * @param keys the keys the request names
 */
export async function checkedForQueue(board: TakenBoard, keys: readonly string[]): Promise<TakenCheck> {
  const found: Found = { tickets: [], seen: new Set<string>() };
  for (const key of keys) await addFound({ board, found, key });
  return refuseTaken(board, found.tickets);
}

async function addFound({ board, found, key, of }: AddFoundGiven): Promise<void> {
  if (found.seen.has(key)) return;
  found.seen.add(key);
  const ticket = await queuedTicket(board, key, of);
  const children = ticket.children ?? [];
  if (children.length === 0) return addOnce(found, ticket);
  const order = childOrder(children, board.source.blockers ? await board.source.blockers(children) : null);
  for (const child of order.keys) await addFound({ board, found, key: child, of: key });
}

function addOnce(found: Found, ticket: Ticket): void {
  if (found.tickets.every((taken) => taken.key !== ticket.key)) found.tickets.push(ticket);
}

/**
 * The first of `tickets` another instance holds, as the answer a queue route refuses with (A11-144, A11-168). A ticket in work with no run here is read again, with
 * its claim, and decided on what the tracker says now: one moved to Todo since the list was read, or claimed by this instance, is queued, with the copy just read. A tracker
 * that cannot be asked is a 503, never "taken": the board does not say another instance holds a ticket it could not read.
 * A list whose claims could not be read marks nothing, so every ticket in work with no run here is read again.
 *
 * @param board the board whose settings, tracker, store and known tickets are read
 * @param tickets the tickets to check, as the list read them
 */
export async function refuseTaken(board: TakenBoard, tickets: readonly Ticket[]): Promise<TakenCheck> {
  const checked: Ticket[] = [];
  for (const listed of tickets) {
    const refusal = isReadNeeded(board, listed) ? await checkListed(board, listed, checked) : keepAsListed(checked, listed);
    if (refusal !== null) return { refusal, tickets };
  }
  return { refusal: null, tickets: checked };
}

function isReadNeeded(board: TakenBoard, listed: Ticket): boolean {
  return !hasRun(board, listed.key) && isInWork(listed, board.settings.takenStates);
}

function keepAsListed(checked: Ticket[], listed: Ticket): null {
  checked.push(listed);
  return null;
}

async function checkListed(board: TakenBoard, listed: Ticket, checked: Ticket[]): Promise<Refusal | null> {
  const read = await readHolder(board.source, listed.key);
  if ("status" in read) return read;
  rememberHolder(board, read.ticket, read.claimant);
  const state = takenState(read.ticket, { takenStates: board.settings.takenStates, claimant: read.claimant, self: board.claimant() });
  if (state !== null && read.claimant !== undefined) return { status: 409, error: takenRefusal(read.ticket.key, state, read.claimant) };
  checked.push(read.ticket);
  return null;
}

/**
 * The ticket and its latest claim as the tracker says them now, or the 503 a queue route answers with when it cannot be asked. A ticket the tracker has none of throws as
 * `queuedTicket` does, so a route's own error handling words it.
 *
 * @param source the tracker the ticket is read from
 * @param key the ticket's key
 */
async function readHolder(source: TicketSource, key: string): Promise<TicketHolder | Refusal> {
  const read = await readTicketCopy(source, key);
  if ("refusal" in read) return read.refusal;
  if (read.ticket === null) throw new Error(`no ticket ${key}`);
  return claimedTicket(source, key, read.ticket);
}

async function readTicketCopy(source: TicketSource, key: string): Promise<TicketCopyRead> {
  try {
    return { ticket: await source.read(key) };
  } catch (error) {
    return { refusal: unreadable(key, error) };
  }
}

async function claimedTicket(source: TicketSource, key: string, ticket: Ticket): Promise<TicketHolder | Refusal> {
  try {
    const claims = source.claims === undefined ? undefined : await source.claims([key]);
    return { ticket, claimant: claims?.get(key) };
  } catch (error) {
    return unreadable(key, error);
  }
}

/**
 * Keep what the tracker just said of `ticket` and its latest claim, so the list and the queue routes after it decide on the same copy.
 *
 * @param board the board whose known tickets are kept
 * @param board.known the tickets and claims the board has been told of
 * @param ticket the ticket the tracker just said
 * @param claimant the ticket's latest claimant, or none
 */
function rememberHolder({ known }: Pick<Board, "known">, ticket: Ticket, claimant: string | undefined): void {
  known.tickets.set(ticket.key, ticket);
  if (claimant === undefined) known.claims.delete(ticket.key);
  else known.claims.set(ticket.key, claimant);
}

/**
 * The ticket a queue route adds: the page's copy, else the tracker's. A ticket with an open decision is queued like any other, and its planner settles it (A11-257).
 * Throws when the tracker has no such ticket: `of` names the parent it is a sub-issue of, when it is one.
 *
 * @param board the board whose known tickets and tracker are read
 * @param board.known the tickets the board has been told of
 * @param board.source the tracker, which reads a ticket the board does not know
 * @param key the key of the ticket to add
 * @param of the key of the parent the ticket is a sub-issue of, when it is one
 */
export async function queuedTicket({ known, source }: Pick<Board, "known" | "source">, key: string, of?: string): Promise<Ticket> {
  const copy = known.tickets.get(key);
  if (copy !== undefined) return copy;
  const fresh = await source.read(key);
  if (fresh === null) throw new Error(of === undefined ? `no ticket ${key}` : `no ticket ${key}, a sub-issue of ${of}`);
  return fresh;
}
