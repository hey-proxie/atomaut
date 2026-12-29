/**
 * The lanes of the swimlane: which session or job draws on which, and in what order they are drawn.
 */
export const GATE = "gate";
export const CI_LANE = "CI";
export const QUEUE_LANE = "merge queue";

/** The actors with a lane of their own name; `worker-<n>` and `reviewer-<n>` are the other two kinds. */
const STANDING = new Set(["product-manager", "ceo", "orchestrator"]);
const SEAT_LANE = /^(?:worker|reviewer)-\d+$/;

/**
 * The lane a session draws on, or `null` when it has none.
 * @param session the session's name, as the store records it
 */
export const laneOf = (session: string) => (STANDING.has(session) || SEAT_LANE.test(session) ? session : null);

/**
 * The lanes, in the order they are drawn: the standing ones, then workers, reviewers, CI and the queue. Only the lanes with something to draw are kept, except the four a reader looks for.
 * @param used the lane names in use, one per bar or wait
 */
export function lanesOf(used: string[]) {
  const numbered = (kind: string) => [...new Set(used.filter((lane) => lane.startsWith(`${kind}-`)))].toSorted((a, b) => Number(a.slice(kind.length + 1)) - Number(b.slice(kind.length + 1)));
  return [GATE, ...STANDING, ...numbered("worker"), ...numbered("reviewer"), CI_LANE, QUEUE_LANE];
}
