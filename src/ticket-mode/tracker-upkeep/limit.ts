// @ts-check
/** The board's signal of a tracker near or at its plan's limit (A11-535): what the upkeep's record says, as the `tracker-full` signal `needs_attention` lists. PURE. */
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { TrackerUpkeep } from "./index.types.ts";

/** The share of the limit at which the board reports a tracker as near full: 225 of Linear's free plan's 250. The ticket sets it. */
export const WARN_SHARE = 0.9;

/** What acts on the signal: a person, since the board only archives closed tickets nothing needs, and files findings no further than its reserve. */
export const TRACKER_FULL_ACT = "no board action: close open tickets or raise the plan's limit; the board archives the closed tickets nothing needs (after 7 days, or, while the tracker holds more than 85% of its limit, an hour after closing when no open ticket is related to it, else canceled after 1 day and done after 2, pass after pass from 90%), and files findings into the room left but the last 4%, which is kept for people";

/**
 * The tracker-upkeep signals of `upkeep`: one `tracker-full` signal when the tracker refused a new ticket, which names the refusal and the last count, else when the last count is at or past {@link WARN_SHARE} of the limit;
 * none otherwise, and none for a tracker with no limit that has refused nothing. PURE.
 */
export function limitSignals(upkeep: TrackerUpkeep): BoardSignal[] {
  const { refused, active, limit, countedAt } = upkeep;
  if (refused !== undefined) return [{ kind: "tracker-full", key: null, reason: `the tracker refused a new ticket: ${refused.message} (${lastCount(upkeep)})${splitWords(upkeep)}`, since: refused.at, act: TRACKER_FULL_ACT }];
  if (active === null || limit === null || active < warnAt(limit)) return [];
  return [{ kind: "tracker-full", key: null, reason: `the tracker holds ${active} of its ${limit} active tickets; at ${limit} it refuses every new ticket${splitWords(upkeep)}`, since: countedAt, act: TRACKER_FULL_ACT }];
}

/** The `split` the last pass of a pressed tracker found, as the end of a reason, or nothing before one. PURE. */
const splitWords = ({ split }: TrackerUpkeep): string => (split === undefined ? "" : `; at the last archive pass ${split.open} were open, ${split.closed} closed and ${split.kept} of those kept`);

/** How the last count of `upkeep` reads in a sentence: `<active> of <limit> active at the last count`, or that there was none. PURE. */
const lastCount = (upkeep: TrackerUpkeep): string => (upkeep.active === null ? "not counted yet" : `${upkeep.active} of ${upkeep.limit ?? "no limit"} active at the last count`);

/** The count at which `limit` is near full. PURE. */
export const warnAt = (limit: number): number => Math.ceil(WARN_SHARE * limit);
