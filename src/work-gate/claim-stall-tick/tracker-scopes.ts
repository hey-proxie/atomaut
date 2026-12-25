/**
 * The scopes of the other declared trackers: each tracker's rows and memory entries are namespaced by its key (`agent-org#476`), so the readers that key by row
 * see only their own rows, and the orders a tracker's rows make name the tracker. The home tracker's entries are the ones with no key.
 */
import { labelsOf } from "../vocabulary.ts";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { subjectRef } from "../../review/review-attribution.ts";

/**
 * (agent-org#747) ONE OTHER DECLARED TRACKER'S CLAIMED ROWS, as the stall pass reads them. `key` is the tracker's declared key (`agent-org`), which every memory
 * entry and order subject of its rows is namespaced by, and `repo` is its `owner/repo`, which a pull request title's reference and the row's label history name.
 * `rows: null` is a tracker whose open rows could not be read, and `claimedComments: null` one whose claimed rows' comments could not: each is SAID as unread
 * and never read as "no claim" (a tracker read as empty would forget every nudge it had sent).
 */
export type TrackerClaims = { key: string; repo: string; rows: any[] | null; claimedComments: any[] | null };
/** A declared tracker with its claimed rows, or the reason its rows were not read. */
export type TrackerUnit = { tracker: TrackerClaims; held: any[]; unread: string | null };
/** What joins a tracker's key to a row number in a memory slot and an order subject: `agent-org#476`, the spelling `subjectRef` gives a pull request. */
export const SCOPE_MARK = "#";
/** The memory entries of a scope this tick was not asked about -- a tracker no longer declared, or no tracker list at all -- which are nobody's to forget here: `source`'s slots `kept` lacks that no unit of `units` names. */
export function unaskedSlots(source: Record<string, unknown>, kept: Record<string, unknown>, units: TrackerUnit[]): Record<string, unknown> {
  const unasked: Record<string, unknown> = {};
  for (const [slot, entry] of Object.entries(source)) {
    if (slot.includes(SCOPE_MARK) && !(slot in kept) && !units.some((unit) => slot.startsWith(`${unit.tracker.key}${SCOPE_MARK}`))) unasked[slot] = entry;
  }
  return unasked;
}
/**
 * An order of another tracker's row, with its subject and delivery key namespaced and its prompt saying which repository the number belongs to (a prompt
 * names a row as `#747`, which the holder's `gh` reads in the repository of its own checkout). A RELEASE carries the tracker's key (agent-org#834), so the
 * performer reads, comments on and declines the row in that tracker and not the home one's of the same number.
 * @param order the order the tick made for the row
 * @param key the tracker's key
 * @param repo the tracker's `owner/repo`
 */
export function namespacedOrder(order: import("../../claims/claim-stall.types.ts").StallOrder, key: string, repo: string): import("../../claims/claim-stall.types.ts").StallOrder {
  const row = /^row-(\d+)$/.exec(order.subject)?.[1];
  if (row === undefined) return order;
  const ref = subjectRef(key, Number(row));
  return { ...order, subject: `row-${ref}`, causeKey: scopedCauseKey(key, order.causeKey),
    ...(order.release === undefined ? {} : { release: { ...order.release, tracker: key } }),
    prompt: `${order.prompt}\n\nTHIS ROW IS \`${ref}\` OF \`${repo}\`, NOT THE PRIMARY'S #${row}: put \`--repo ${repo}\` on every \`gh\` command that names it, and read its number as \`${ref}\`.` };
}

/**
 * A claim's delivery key as the ledger records it for another tracker's row: `<session>/claim-stalled/row-<n>/nudge-<at>` becomes `.../row-agent-org#<n>/...`,
 * so a nudge of `agent-org#476` and one of the home tracker's `476` are two entries in the ledger. The home tracker's keys are unchanged.
 * @param key the tracker's key, `""` for the home tracker
 * @param causeKey the delivery key of a claim's nudge, as the tick names it
 */
export function scopedCauseKey(key: string, causeKey: string): string {
  return key === "" ? causeKey : causeKey.replace(/\/row-(\d+)\//, (_whole, row) => `/row-${subjectRef(key, Number(row))}/`);
}
/** `scopedView`'s inverse: `view`'s entries, each under `prefix`. PURE. */
export function scopedUnder<T>(prefix: string, view: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(view).map(([slot, entry]) => [`${prefix}${slot}`, entry]));
}
/**
 * One tracker's entries of a memory (those under `prefix`, `agent-org#`), with the prefix taken off, so the readers that key by row see their own rows.
 * @param memory the whole memory, every tracker's entries
 * @param prefix the tracker's prefix, such as `agent-org#`
 */
export function scopedView<T>(memory: Record<string, T>, prefix: string): Record<string, T> {
  return Object.fromEntries(Object.entries(memory).filter(([slot]) => slot.startsWith(prefix)).map(([slot, entry]) => [slot.slice(prefix.length), entry]));
}
/**
 * The home tracker's entries of a memory: a bare row number, with no tracker key before it.
 * @param memory the whole memory, every tracker's entries
 */
export function unscoped<T>(memory: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(memory).filter(([slot]) => !slot.includes(SCOPE_MARK)));
}
/**
 * Each tracker with its claimed rows, or the reason its rows were not read; an unread tracker is said here, once per tick.
 * @param trackers the declared trackers, each with its rows
 * @param log where the unread trackers are said
 */
export function trackerUnits(trackers: TrackerClaims[], log: (line: string) => void) {
  return trackers.map((tracker) => {
    const heldRows = tracker.rows === null ? [] : tracker.rows.filter((r) => labelsOf(r).includes(CLAIM_LABEL));
    const unread = tracker.rows === null ? "its open rows could not be read"
      : heldRows.length > 0 && tracker.claimedComments === null ? "the comments on its claimed rows could not be read" : null;
    if (unread !== null) log(`claim-stall: tracker \`${tracker.key}\` (${tracker.repo}): ${unread} -- its claimed rows were NOT evaluated this tick (UNREAD, which is not "no claim"; its nudge memory is kept).\n`);
    return { tracker, held: heldRows, unread };
  });
}
