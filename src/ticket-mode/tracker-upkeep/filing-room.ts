// @ts-check
/**
 * How many more tickets agents may file on a tracker with an issue limit (HEY-293), from the upkeep's record: the board fills the limit up to a small reserve, which stays for people and urgent tickets (`file_ticket` asks for no
 * room). The filing pass, the hand-offs of pull requests and a release's sentence all ask here. PURE.
 */
import type { TrackerUpkeep } from "./state.ts";

/** The share of the limit agents never fill, in percent: 10 of Linear's free plan's 250. */
export const RESERVE_PERCENT = 4;

/** The places of `limit` agents never fill. PURE. */
export const reserveOf = (limit: number): number => Math.ceil((limit * RESERVE_PERCENT) / 100);

/**
 * How many more tickets agents may file by the upkeep's record: its `limit` less the reserve, its `active` tickets and the requests `queued` to the ticket writer, never below 0; 0 while a `refused` ticket stands; and null, no limit, for a tracker with none or one never counted. PURE.
 */
export function filingRoom({ active, limit, refused, queued = 0 }: Pick<TrackerUpkeep, "active" | "limit" | "refused" | "queued">): number | null {
  if (refused !== undefined) return 0;
  if (active === null || limit === null) return null;
  return Math.max(0, limit - reserveOf(limit) - active - queued);
}
