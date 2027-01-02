// @ts-check
/**
 * Which runs hold a footprint against the runs queued behind them, and which of them a queued run contests with.
 */
import { openPulls, type ViewEntry } from "../../view-types-and-filters.ts";
import { sequencedBlockers } from "../../waits-on.ts";
import { rememberedBy } from "./remembered.ts";

/** The tracker's states that end a ticket's work: a run on such a ticket is done, or was dropped, and holds nothing once it is not live. */
export const ENDED_TICKETS: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * Whether a run holds its footprint against the runs queued behind it: it is live, or it has a pull request still open and its ticket has not
 * ended. That is a finished run, a draft too, or a queued review round, which keeps the pull requests it continues.
 * Worked out once for each entry.
 * @param entry the run
 */
export const isHolding = rememberedBy(holdsFootprint);

function holdsFootprint(entry: ViewEntry): boolean {
  if (entry.phase === "starting" || entry.phase === "running") return true;
  const isPullsOpen = entry.phase === "finished" || entry.review !== undefined;
  return isPullsOpen && openPulls(entry).length > 0 && !ENDED_TICKETS.has(entry.trackerState ?? "");
}

/** The runs of `entries` that hold their footprint ({@link isHolding}), in queue order, found once for each list: the overlap search walks these and not every finished run. PURE. */
export const holdingRunsOf = rememberedBy((entries: readonly ViewEntry[]) => entries.filter(isHolding));

/** The keys of the runs the run `entry` is sequenced behind, found once for each entry. PURE. */
const sequencedKeysOf = rememberedBy((entry: ViewEntry): ReadonlySet<string> => new Set(sequencedBlockers(entry).map(({ key }) => key)));

/**
 * Whether two runs are sequenced on purpose: one is a blocker of the other (`waitsOn`, `stackedOn`), so they are never held against each other, and a planner is not shown the other's paths. PURE.
 * @param entry a run
 * @param other the run it is compared with
 */
export const isSequenced = (entry: ViewEntry, other: ViewEntry): boolean => sequencedKeysOf(entry).has(other.ticket.key) || sequencedKeysOf(other).has(entry.ticket.key);

/**
 * Whether `other` is a run a queued run contests paths with: a run that holds its footprint, other than its own and not sequenced with it. PURE.
 * @param entry the queued run
 * @param other the run it is compared with
 */
export const isCompeting = (entry: ViewEntry, other: ViewEntry): boolean => other.ticket.key !== entry.ticket.key && isHolding(other) && !isSequenced(entry, other);
