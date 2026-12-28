/** module: a MISS is a scheduled run that used up the board's tries (HEY-556): nobody can do more for it than its workflow's next scheduled run does. PURE. */
import type { UnacquiredRecord } from "./store.types.ts";

/** How many misses of a workflow are kept and named: two in a row are a person's. */
export const MISSES_KEPT = 2;

export const isMiss = ({ pull, view }: UnacquiredRecord): boolean => pull === null && view?.state === "spent";

/** The misses among `records`, one list for each repository's workflow, oldest run first: GitHub's run ids grow, and a rerun keeps its own. */
export function missesByWorkflow(records: readonly UnacquiredRecord[]): UnacquiredRecord[][] {
  const oldestFirst = records.filter(isMiss).toSorted((a, b) => a.runId - b.runId);
  return Map.groupBy(oldestFirst, ({ repository, workflow }) => `${repository}:${workflow}`).values().toArray();
}
