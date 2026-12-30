// @ts-check
import type { ViewEntry } from "../../board-view/view-types-and-filters.ts";
import { CONCLUDED, RESULT_KINDS } from "../../board-view/view-types-and-filters.ts";
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import { queueToContinue } from "../steps/queue-next-step.ts";

/**
 * Why `entry` cannot be retried, or null when it can. PURE.
 * A run whose result is its pull requests would only make them again. A parked run keeps its workspace, because a second one would take the same herdr name.
 * A caller reports this reason instead of a retry that did not happen.
 * @param entry the queued run to retry
 */
export function retryRefusal(entry: ViewEntry): string | null {
  const { key } = entry.ticket;
  if (entry.phase !== "finished") return `${key} is ${entry.phase === "queued" ? "queued" : "still running"}, not finished`;
  const kind = entry.outcome?.kind ?? "";
  if (RESULT_KINDS.has(kind)) return queueToContinue(entry) ??  `${key} ended with its result, ${kind}: retried, it would only make its pull requests again`;
  if (CONCLUDED.has(kind)) return `${key} concluded (${kind}) with nothing more to do`;
  if (isParked(entry)) return `${key} still holds its workspace: close it first`;
  return null;
}
