/**
 * The card's line for a Decisions round that ended with no worker (HEY-325), PURE.
 *
 * @module
 */
import { pullLabel } from "../pull-label.ts";
import { openPulls, type ViewEntry } from "../view-types-and-filters.ts";

const SHORT_HEAD = 8;

/**
 * Why the Decisions round of `entry` ran no worker, or null. It speaks of the approved heads only, so a pull request that merged, closed or has another head leaves it. With more than one pull request on the run, each is named.
 */
export function settledDecisionsLine(entry: ViewEntry): string | null {
  const open = openPulls(entry);
  const approved = entry.decisionsSettled?.pulls ?? [];
  const standing = approved.filter(({ url, head }) => open.some((pull) => pull.url === url) && (entry.pullHeads?.[url]?.head ?? head) === head);
  if (standing.length === 0) return null;
  const named = standing.map(({ url, head }) => `${approved.length > 1 ? `${pullLabel(url)} at ` : ""}${head.slice(0, SHORT_HEAD)}`);
  return `Decisions round ended without a worker: the reviewer read the decision and approved ${named.join(" and ")}`;
}
