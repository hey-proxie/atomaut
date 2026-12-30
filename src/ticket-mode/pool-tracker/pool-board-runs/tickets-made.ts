// @ts-check
/**
 * The tickets a new-ticket run made, as the board shows them: read back from the tracker and checked against the record the hook kept (A11-135).
 */

import { hasPlan } from "../../board-view/view-types-and-filters/pick-filters.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { RunPlace } from "../../pool/pool-paths.types.ts";
import { log, messageOf, writerPlace } from "../../pool/pool-state.ts";
import type { WriterRun, WriterTicket } from "../../queue/queue-entries-and-outcomes.ts";
import { CREATED_FILE, readCreatedKeys } from "../../run-filing/writer/created-tickets.ts";
import { isInPickScope } from "../../ticket-picking/pick-scope.ts";
import type { Made } from "../pool-board-runs.types.ts";
import { readBack } from "../ticket-read-back.ts";
import type { FiledOf, FoundTicket, MadeTicket } from "./tickets-made.types.ts";

/**
 * The tickets a new-ticket run made, as the board shows them (A11-135). The run's record names each ticket the hook saw it create, and each is read back
 * from the tracker for its address, title, priority and project. When `tickets.plan` is set, each must have a plan attached. A key the outcome names that the record does not hold is
 * a problem, and is not shown: the run named a ticket it did not create. A record that cannot be read shows nothing and is the problem.
 * @param context the pool
 * @param place the run's folder
 * @param named the ticket keys the run's outcome names
 */
export async function ticketsMade(context: PoolContext, place: Pick<RunPlace, "dir">, named: readonly string[]): Promise<Made> {
  const recorded = readCreatedKeys(place.dir);
  if (recorded === null) return { tickets: [], problems: [`${CREATED_FILE} cannot be read, so the tickets it made cannot be checked`] };
  const unrecorded = named.filter((key) => !recorded.includes(key)).map((key) => `it names ${key}, a ticket it did not create`);
  const checked = await Promise.all([...new Set(recorded)].map((key) => madeTicket(context, key)));
  return { tickets: checked.map(({ ticket }) => ticket), problems: [...unrecorded, ...checked.flatMap(({ problem }) => (problem === null ? [] : [problem]))] };
}

/**
 * One ticket the run made, read back from the tracker, and the problem with it, if it has one. A ticket the run filed is filed whether or not it can be read back (A11-359, A11-361): when every try of the read-back fails the ticket is shown by
 * its key alone and is no problem, so its card reads Done naming the key the writer reported. A tracker that answers it holds no such ticket, or one with no plan, is a problem.
 * @param context the pool
 * @param key the ticket's key
 */
async function madeTicket(context: PoolContext, key: string): Promise<MadeTicket> {
  const { settings } = context;
  const unread: WriterTicket = { key, url: null, inPick: false };
  const read = await readBackLogged(context, key);
  if (read === null) return { ticket: unread, problem: null };
  if (read.found === null) return { ticket: unread, problem: `${key} is not in the tracker` };
  const found = read.found;
  const ticket: WriterTicket = { key, url: found.url, inPick: isInPickScope(settings.pick, found), title: found.title, priority: found.priority, project: found.project ?? undefined };
  if (settings.plan !== null && !hasPlan(found, new RegExp(settings.plan))) return { ticket, problem: `${key} has no plan attached` };
  return { ticket, problem: null };
}

/**
 * The ticket read back by {@link readBack}, or null when every try threw: that is logged, and the ticket's card shows the key alone.
 * @param context the pool
 * @param key the ticket's key
 */
async function readBackLogged(context: PoolContext, key: string): Promise<FoundTicket | null> {
  try {
    return { found: await readBack(context, key) };
  } catch (error) {
    log(`${key}: the writer reported it filed, and it could not be read back from the tracker, so its card shows the key alone: ${messageOf(error).split("\n", 1)[0]}`);
    return null;
  }
}

/**
 * The tickets a run's record holds, for a run that ends without its outcome read (A11-135): the agent filed them before it ended, so they are shown as
 * made. No tracker call is made on this path, so each is shown by key, without its address, and without a Pick claim (`inPick` is null). A record that
 * cannot be read is named as the problem, since the tickets it made cannot then be shown.
 * @param context the pool
 * @param run the ended writer run
 */
export function filedOf(context: PoolContext, run: WriterRun): FiledOf {
  const keys = readCreatedKeys(writerPlace(context, run).dir);
  if (keys === null) return { tickets: [], problem: `${CREATED_FILE} cannot be read, so the tickets it filed cannot be shown` };
  return { tickets: keys.map((key) => ({ key, url: null, inPick: null })), problem: null };
}
