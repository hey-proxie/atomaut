// @ts-check
/**
 * A page of tickets as the board's page is sent it: each is known to the board, and one another instance holds says so.
 */
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { ScopePage, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { ReadBoard, TakenMark, TicketsPageView } from "../read-routes.types.ts";
import { isInWork, takenState } from "../ticket-picking/pick-taken.ts";

/** Whether the queue of `store` holds a run for the ticket `key`, in any phase. */
export const hasRun = ({ store }: Pick<ReadBoard, "store">, key: string): boolean => store.get().entries.some((entry) => entry.ticket.key === key);

/** A page of tickets as `board`'s page is sent it: each is known to the board, as a listed ticket is, so it can be queued, and the claim of an in-work one is read. `page` is the scope's page. */
export async function pageView(board: Pick<ReadBoard, "settings" | "source" | "store" | "known" | "claimant">, page: ScopePage): Promise<TicketsPageView> {
  for (const ticket of page.tickets) board.known.tickets.set(ticket.key, ticket);
  await readClaims(board, page.tickets);
  return { ...page, tickets: page.tickets.map((ticket) => withTaken(board, ticket)) };
}

/**
 * Read the claim of each of `tickets` a claim could matter for: in a taken state, with no run here. The answer replaces what `board` kept for them. A source with no
 * `claims` answers none, so none is taken; one that cannot be asked leaves none of these taken either, since a claim the board could not read is not another instance's.
 * The queue route reads again before it refuses anything.
 */
export async function readClaims(board: Pick<ReadBoard, "settings" | "source" | "store" | "known">, tickets: readonly Ticket[]): Promise<void> {
  const keys = forgetClaims(board, tickets);
  const { source } = board;
  if (keys.length === 0 || !hasFeatures(source, "claims")) return;
  await answerClaims(board, source, keys);
}

/** Sets in `board`'s known claims the claimant each of `keys` has, as `source` says; a failure is said on stderr and leaves none taken. */
async function answerClaims(board: Pick<ReadBoard, "known">, source: Offering<TicketSource, "claims">, keys: string[]): Promise<void> {
  try {
    const claims = await source.claims(keys);
    for (const [key, claimant] of claims) board.known.claims.set(key, claimant);
  } catch (error) {
    process.stderr.write(`ticket:serve: the tracker could not say who claimed the in-work tickets, so none is shown as taken: ${String((error as Error)?.message ?? error)}\n`);
  }
}

/** The keys of `tickets` that a claim could matter for, whose claims `board` forgets first so that they are read again. */
function forgetClaims(board: Pick<ReadBoard, "settings" | "store" | "known">, tickets: readonly Ticket[]): string[] {
  const keys = tickets.filter((ticket) => !hasRun(board, ticket.key) && isInWork(ticket, board.settings.takenStates)).map((ticket) => ticket.key);
  for (const key of keys) board.known.claims.delete(key);
  return keys;
}

/**
 * A `ticket`, as the page is sent it, with `taken` where another instance holds it (A11-144, A11-168): the tracker shows it in a taken state and its latest claim, as `board` last read it, names another instance. A ticket this instance holds a run for is never taken. Pick shows the state and does not let the ticket be queued here.
 */
export function withTaken<T extends Ticket>(board: Pick<ReadBoard, "settings" | "store" | "known" | "claimant">, ticket: T): T & TakenMark {
  const isHeld = hasRun(board, ticket.key);
  const state = isHeld ? null : takenState(ticket, { takenStates: board.settings.takenStates, claimant: board.known.claims.get(ticket.key), self: board.claimant() });
  return state === null ? ticket : { ...ticket, taken: state };
}
