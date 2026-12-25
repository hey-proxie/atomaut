/**
 * (agent-org#747) ONE OTHER DECLARED TRACKER'S CLAIMED ROWS, as the stall pass reads them. `key` is the tracker's declared key (`agent-org`), which every memory
 * entry and order subject of its rows is namespaced by, and `repo` is its `owner/repo`, which a pull request title's reference and the row's label history name.
 * `rows: null` is a tracker whose open rows could not be read, and `claimedComments: null` one whose claimed rows' comments could not: each is SAID as unread
 * and never read as "no claim" (a tracker read as empty would forget every nudge it had sent).
 */
export type TrackerClaims = { key: string; repo: string; rows: any[] | null; claimedComments: any[] | null };
/** A declared tracker with its claimed rows, or the reason its rows were not read. */
export type TrackerUnit = { tracker: TrackerClaims; held: any[]; unread: string | null };
