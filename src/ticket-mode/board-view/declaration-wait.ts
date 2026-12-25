/**
 * The time between a run's merge and the board's read of what the merged pull requests declared (`Closes` or `Partial:`, A11-181). A merge is recorded at once and its body is read at the next tracker refresh, so the gap is normal and asks nothing of a person (HEY-408).
 */
import { settledByPulls } from "./pull-settled.ts";
import { HANDED_BACK, type ViewEntry } from "./view-types-and-filters.ts";

const SETTLED_TRACKER_STATES: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * Whether the run only waits for the board to read what its merged pull requests declared: the read has not failed and is not overdue. PURE.
 * @param entry the run
 */
export const awaitsDeclaration = (entry: ViewEntry): boolean => isDeclarationUnread(entry) && entry.declarationUnread === undefined && !hasOwnReason(entry);

/**
 * Whether the run has merged with a `partial` whose merged bodies are not read yet, and the tracker has not settled its ticket, so nothing is acted on until they are. A run whose ticket a person completed is never read, so it is not one. PURE.
 * @param entry the run
 */
export function isDeclarationUnread(entry: ViewEntry): boolean {
  if (entry.phase !== "finished" || entry.completedBy === "person" || SETTLED_TRACKER_STATES.has(entry.trackerState ?? "")) return false;
  return entry.partial !== undefined && entry.declared === undefined && settledByPulls(entry) === "completed";
}

/**
 * Whether the run has a reason of its own to need a person, which the read of its bodies does not answer: the board handed it back, or its outcome did. PURE.
 * @param entry the run
 */
export const hasOwnReason = (entry: ViewEntry): boolean => entry.handedBack !== undefined || HANDED_BACK.has(entry.outcome?.kind ?? "");
