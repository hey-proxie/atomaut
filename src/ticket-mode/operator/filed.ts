// @ts-check
/**
 * The operator run's one item of its own (A11-555): `filed-unqueued`, a ticket the board or a worker filed in the last 7 days (A11-554's ledger, `board-filing.json`) that is still open, and is not on the board. A11-554's
 * filer queues nothing it files ("the operator run or a person queues it"), so this item is how the operator finds them; its action is `queue` on the saved choice.
 *
 * A PARKED FINDING (HEY-324, `board-filing/descent/`) is not offered: the chairman's list names its chain instead.
 *
 * NEITHER IS A TICKET A PERSON TOOK OFF THE BOARD (HEY-574, `removals/`), until a person queues it again, NOR ONE WITH AN OPEN BLOCKER.
 *
 * IT LIVES HERE, NOT IN `needs-attention.ts`, which another ticket holds: the chairman's `needs_attention` does not list it.
 *
 * "OPEN" IS THE TRACKER'S SEARCH, WHICH READS OPEN TICKETS ONLY (`GET /api/search`), by the ticket's key. A key the search does not find, or finds held by another instance, is not offered, and is not searched for again for {@link RECHECK_MS}, nor is a blocked one, so
 * the 70 or so tickets a week the filer may file are not searched for at every sweep turn.
 */
import { withinTime } from "../../install/time-limit.ts";
import type { BoardClient } from "../../mcp/board/board-client.types.ts";
import { readSearch } from "../../mcp/board/board-reads.ts";
import { loadLedger, WINDOW_MS, WRITER_REQUEST_PREFIX } from "../board-filing/ledger.ts";
import type { FilingLedger } from "../board-filing/ledger.types.ts";
import { firstLine } from "../decisions/decision-route.ts";
import { isOpenBlocker } from "../idle-fill/detect.ts";
import { READ_TIMEOUT_MS } from "../queue/start-reads.ts";
import type { Checked, Filed, FiledItem, FiledReads, Filing, FilingWindow, OpenTicketRead, OpenTitle, RecentFilings } from "./filed.types.ts";

/** How long a key the search did not find open, or found blocked, is left alone. */
export const RECHECK_MS = 60 * 60 * 1000;

/** Tickets of the tracker's own ending states, which the search leaves out already; named here so a search that includes them is still read right. */
const ENDED: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * The `filed-unqueued` items: each ticket the filing ledger records as filed in the last 7 days, not on the board and not removed by a person, that the tracker's search finds open, not held by another instance and not blocked, oldest
 * filing first. A ledger that cannot be read, or a search or blockers read that fails, gives a failure sentence for that read and no item from it: it is not read as no filings, and a failed read is not remembered. `reads` holds the board,
 * the ledger's folder, the board's and the removed keys, the tracker's blockers read, the clock and the memory.
 */
export async function filedUnqueued(reads: FiledReads): Promise<Filed> {
  const listed = recentFilings(reads);
  if ("failure" in listed) return { items: [], failures: [listed.failure] };
  const checked = await Promise.all(listed.filings.map((filing) => itemOf(reads, filing)));
  const found = checked.flatMap(({ item }) => (item === undefined ? [] : [item]));
  const failures = checked.flatMap(({ failure }) => (failure === undefined ? [] : [failure]));
  const unblocked = await unblockedOf(reads, found);
  return { items: unblocked.items, failures: [...failures, ...unblocked.failures] };
}

/**
 * `found` without the tickets the tracker records an open blocker of. A read that fails, or does not answer in time, offers none of them, says so, and remembers nothing. A tracker with no blockers read leaves them all.
 *
 * @param reads `tracker` is asked, within `readMs`, and `leftAlone` remembers each blocked ticket until {@link RECHECK_MS} after `now`
 * @param found the items of the tickets the search found open
 */
async function unblockedOf(reads: FiledReads, found: readonly FiledItem[]): Promise<Filed> {
  const isAsked = found.length > 0 && reads.tracker.blockers !== undefined;
  return isAsked ? checkBlockers(reads, found) : { items: [...found], failures: [] };
}

/** What `unblockedOf` answers once there is something to ask the tracker of `reads` about the `found` items, or the failure that says why it could not be asked. */
async function checkBlockers(reads: FiledReads, found: readonly FiledItem[]): Promise<Filed> {
  try {
    return { items: await withoutBlocked(reads, found), failures: [] };
  } catch (error) {
    return { items: [], failures: [`the tracker's blockers could not be read: ${firstLine(error)}`] };
  }
}

/** `found` without the blocked ones, which `leftAlone` remembers from `now`; `tracker` says which those are, within `readMs`. THROWS when it cannot be asked. */
async function withoutBlocked({ tracker, now, leftAlone, readMs = READ_TIMEOUT_MS }: FiledReads, found: readonly FiledItem[]): Promise<FiledItem[]> {
  const read = Promise.resolve(tracker.blockers?.(found.map(({ key }) => key)));
  const blockers = await withinTime(readMs, "the tracker's blockers read", read);
  const blocked = new Set(found.filter(({ key }) => (blockers?.get(key) ?? []).some(isOpenBlocker)).map(({ key }) => key));
  for (const key of blocked) leftAlone.set(key, now + RECHECK_MS);
  return found.filter(({ key }) => !blocked.has(key));
}

/** The item for `filing` when the tracker finds its ticket open, nothing when it does not (remembered in `reads` so it is left alone for {@link RECHECK_MS}), or the failure when the search fails (not remembered, so the next turn asks again). */
async function itemOf(reads: FiledReads, filing: Filing): Promise<Checked> {
  const { board, now, leftAlone } = reads;
  if ((leftAlone.get(filing.key) ?? 0) > now) return {};
  const search = await openTicket(board, filing.key);
  if ("failure" in search) return { failure: `${filing.key}: ${search.failure}` };
  if (search.open === null) leftAlone.set(filing.key, now + RECHECK_MS);
  return search.open === null ? {} : { item: { kind: "filed-unqueued", key: filing.key, reason: `${filing.key} "${search.open.title}" was filed by the board or a worker and is not queued`, since: filing.filedAt, act: `queue(keys: ["${filing.key}"]) on the saved choice` } };
}

/** Whether the ledger's entry `id` records a ticket: a request handed to the ticket writer records the id of its writer run (HEY-161), which no tracker search finds. */
const isTicketFiling = (id: string): boolean => !id.startsWith(WRITER_REQUEST_PREFIX);

/** The tickets the filing ledger in `stateDir` records within 7 days of `now` that are not in `onBoard` or `removed`, oldest first, each once; or why the ledger could not be read. */
function recentFilings({ stateDir, now, onBoard, removed }: FiledReads): RecentFilings {
  try {
    const entries = queueable(loadLedger(stateDir), { now, onBoard, removed });
    return { filings: new Map(entries.toSorted((a, b) => a.filedAt - b.filedAt).map((entry) => [entry.key, entry])).values().toArray() };
  } catch (error) {
    return { failure: `the filing ledger could not be read: ${firstLine(error)}` };
  }
}


/** The ticket `key` names when the tracker's search, asked through `board`, finds it open and free for this board (`open` is null when it does not), or why the search failed. */
async function openTicket(board: BoardClient, key: string): Promise<OpenTicketRead> {
  try {
    return { open: openIn(await readSearch(board, key), key) };
  } catch (error) {
    return { failure: `the tracker's search failed: ${firstLine(error)}` };
  }
}

/** The open ticket of `key` among the search's `results`, or null when it is not open or is taken. PURE. */
function openIn(results: Awaited<ReturnType<typeof readSearch>>, key: string): OpenTitle | null {
  const found = results.find((each) => each.key === key);
  return found === undefined || found.taken !== undefined || ENDED.has(found.statusType ?? "") ? null : { title: found.title };
}

/** The filings of `ledger` within 7 days of `now` that are not in `onBoard` or `removed` and were not parked. PURE. */
function queueable(ledger: FilingLedger, { now, onBoard, removed }: FilingWindow): Filing[] {
  const { filed, descent = {} } = ledger;
  const isOpenToQueue = ([id, { key, filedAt }]: [string, Filing]): boolean => isTicketFiling(id) && now - filedAt < WINDOW_MS && !onBoard.has(key) && !removed.has(key) && descent[key]?.parked !== true;
  return Object.entries(filed).filter(isOpenToQueue).map(([, entry]) => entry);
}
