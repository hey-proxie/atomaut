// @ts-check
/**
 * HOW MANY POINTS EACH CALL SPENT: the cost its response carried, the pool's own counter put back on the calls that moved it, else the floor.
 */

import type { LedgerEntry } from "./parse-ledger.ts";

/**
 * @param e the ledger line of one call
 * @returns the points a RESPONSE or the pool's counter said this call spent; a share of a movement that covered several calls is not read
 */
export const readCost = (e: LedgerEntry) => (e.settled === "shared" ? 0 : e.cost ?? 0);

/**
 * A call's points: the cost the response carried, else ONE for a call known (`graphql`) or inferred (`graphql?`) to spend
 * the GRAPHQL pool, else none. An empty cost is "at least one point", never zero, so the floor under-reads and never over-reads.
 * @param entry the ledger line of one call
 */
export function points(entry: LedgerEntry) {
  if (entry.cost !== null) return entry.cost;
  return entry.resource.startsWith("graphql") ? 1 : 0;
}

/**
 * (agent-org#1395) THE POOL'S OWN COUNTER, PUT BACK ON THE CALLS THAT MOVED IT. Measured 2026-10-13: a pool that went from full to 5 of 5000 in an hour had 1,557
 * ledger lines, none with a `cost`, so each read as the one-point floor and the ledger explained 30% of it. `plugins/github/wrapper/gh` now writes the pool's counter beside every
 * `api graphql` call, and the counter's movement between two readings IS the points spent between them, by whoever, so this gives each reading the movement since
 * the one before it (`settled: "read"`), and shares a movement that covered readings it could not make (a `pr list`, whose response head the wrapper does not
 * ask for) across those calls and the reading that closed it (`settled: "shared"`, an inference and said as one). Per account, in time order; a counter that
 * went BACK within one reset window is two calls answered out of order, and moves nothing.
 *
 * THE FIRST READING OF A RESET WINDOW IS A BASELINE, never a movement: a ledger is trimmed, so the first line it holds may be the window's four-hundredth call, and
 * giving it the whole counter would charge a handful of calls with an hour. A line whose response carried its own `cost` keeps it and is taken out of the movement.
 * What a movement holds beyond that and has no call to go to is `unplaced`, on the reading that closed it: spend by a holder of the token that is not in the
 * ledger, which is the one thing a counter shows and a ledger line cannot.
 * Each reset window keeps its own baseline, since a token's window resets on its own clock and one account can run several at once; a single baseline
 * would restart on every switch and read most readings as the floor.
 * @param entries the ledger lines to settle
 * @returns the same lines in the same order; the argument is not changed
 */
export function settle(entries: LedgerEntry[]): LedgerEntry[] {
  const out = entries.map((e) => ({ ...e }));
  for (const indices of unsettledByAccount(out).values()) shareAccount(out, indices);
  return out;
}

function unsettledByAccount(out: LedgerEntry[]): Map<string, number[]> {
  const byAccount: Map<string, number[]> = new Map();
  out.forEach((entry, index) => {
    if (entry.settled !== undefined || !entry.resource.startsWith("graphql")) return;
    byAccount.set(entry.account, [...(byAccount.get(entry.account) ?? []), index]);
  });
  return byAccount;
}

function shareAccount(out: LedgerEntry[], indices: number[]): void {
  indices.sort((a, b) => Date.parse(out[a].time) - Date.parse(out[b].time) || a - b);
  const before: Map<number, number> = new Map();
  const pending: Map<number, number[]> = new Map();
  const claimed = new Set<number>();
  for (const index of indices) shareOne({ out, index, before, pending, claimed });
}

type SharePr = Readonly<{ out: LedgerEntry[]; index: number; before: Map<number, number>; pending: Map<number, number[]>; claimed: Set<number>; }>;

/**
 * A counter-less line waits in every window's list until the first reading that brackets it claims it, since its own window is not known.
 * A window's baseline clears only that window's list, so a line is never lost to another window's baseline.
 * @param share the reading being settled and the state it is settled against
 * @param share.out the ledger lines being settled, changed in place
 * @param share.index the place of this reading in `out`
 * @param share.before each reset window's last counter reading
 * @param share.pending each window's lines still waiting for a share
 * @param share.claimed the lines already given a share
 */
function shareOne({ out, index, before, pending, claimed }: SharePr): void {
  const entry = out[index];
  if (entry.used === undefined || entry.reset === undefined) { for (const list of pending.values()) list.push(index); return; }
  const last = before.get(entry.reset);
  before.set(entry.reset, Math.max(last ?? 0, entry.used));
  const gap = (pending.get(entry.reset) ?? []).filter((j) => !claimed.has(j));
  pending.set(entry.reset, []);
  if (last === undefined) return;
  gap.forEach((j) => claimed.add(j));
  entry.moved = Math.max(0, entry.used - last);
  placeMovement({ out, index, gap, moved: entry.moved });
}

type PlacePr = Readonly<{ out: LedgerEntry[]; index: number; gap: number[]; moved: number; }>;

/**
 * The closing reading takes the remainder first, since it is the one call whose own movement is in the figure.
 * @param place the movement to place and the readings it covers
 * @param place.out the ledger lines being settled, changed in place
 * @param place.index the place of the closing reading in `out`
 * @param place.gap the places of the counter-less lines it closes
 * @param place.moved the points the counter moved between the two readings
 */
function placeMovement({ out, index, gap, moved }: PlacePr): void {
  const readings = out; const entry = readings[index];
  const unknown = [...gap, index].filter((j) => readings[j].cost === null);
  const left = Math.max(0, moved - [...gap, index].reduce((sum, j) => sum + (readings[j].cost ?? 0), 0));
  if (unknown.length === 0) { if (left > 0) entry.unplaced = left; return; }
  const share = Math.floor(left / unknown.length);
  const extra = left - share * unknown.length;
  const order = [index, ...gap].filter((j) => readings[j].cost === null);
  order.forEach((entryIndex, rank) => { readings[entryIndex].cost = share + (rank < extra ? 1 : 0); readings[entryIndex].settled = unknown.length === 1 ? "read" : "shared"; });
}
