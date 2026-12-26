/**
 * The held decisions of one ticket (HEY-348): changes of its Decisions the board could start no round for, as its run log tells them. The writer logs by it and the dropped-rounds source lists by it. PURE.
 *
 * @module
 */
import type { RoundCause, RunEvent } from "./run-log.types.ts";
import type { HeldDecisions } from "./held-decisions.types.ts";

/** The causes of a `round` event that briefs no worker with a change of the Decisions. */
const BRIEFS_NO_WORKER: ReadonlySet<RoundCause> = new Set(["rereview", "talk", "standoff-planner", "cap-planner", "cycle-planner"]);

/** Whether `event` is a `round` whose worker is briefed with a change of the Decisions. */
export const doesBriefWorker = (event: RunEvent): boolean => event.kind === "round" && !BRIEFS_NO_WORKER.has(event.cause);

/** Whether `event` queued a run whose worker is given the ticket's present text. A `requeued` event marked `next` only stores a choice for a later round, and queues nothing. */
const doesQueueRun = (event: RunEvent): boolean => event.kind === "queued" || (event.kind === "requeued" && event.next !== true);

/** Whether `event` ends a held decision with nothing left to list: it was taken back, or a worker's round answers it. */
const doesAnswer = (event: RunEvent): boolean => (event.kind === "decision-held" && event.step === "cleared") || doesBriefWorker(event);

/** The causes of a `round` event whose round is a planner's. */
const PLANNERS_ROUNDS: ReadonlySet<RoundCause> = new Set(["standoff-planner", "cap-planner"]);

/** The held decisions of the ticket whose run log is `log`. */
export const heldDecisionsOf = (log: readonly RunEvent[]): HeldDecisions => {
  let held: HeldDecisions = { open: null, passed: [] };
  for (const event of withoutPlannerRequeues(log)) held = walked(held, event);
  return held;
};

/** `log` without each `requeued` event that queued a planner's round again (HEY-380): no worker is given the ticket's text by one. */
function withoutPlannerRequeues(log: readonly RunEvent[]): readonly RunEvent[] {
  let isPlanning = false;
  return log.filter((event) => {
    if (event.kind === "round") isPlanning = PLANNERS_ROUNDS.has(event.cause);
    return !(isPlanning && event.kind === "requeued");
  });
}

/** `held` with `event` read into its open decision. A merge logged after a dismissal that listed it changes nothing: the item's target is what it was filed by (HEY-379). */
function walked(held: HeldDecisions, event: RunEvent): HeldDecisions {
  const { open, passed } = held;
  if (event.kind === "decision-held" && event.step === "held") return { passed, open: { reason: event.reason, why: event.why, ...(event.atWork === undefined ? {} : { atWork: event.atWork }), merges: open?.merges ?? [] } };
  if (open === null) return held;
  if (event.kind === "dismissed") return event.left === undefined ? held : { passed, open: { ...open, left: { url: event.left, at: event.at } } };
  if (event.kind === "merged") return open.left === undefined ? { passed, open: { ...open, merges: [...open.merges, { url: event.url, at: event.at }] } } : held;
  if (doesQueueRun(event)) return { open: null, passed: open.merges.length > 0 ? [...passed, open] : passed };
  return doesAnswer(event) ? { open: null, passed } : held;
}
