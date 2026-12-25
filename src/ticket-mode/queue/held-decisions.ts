/**
 * The held decisions of one ticket (HEY-348): changes of its Decisions the board could start no round for, as its run log tells them. The writer logs by it and the dropped-rounds source lists by it. PURE.
 *
 * @module
 */
import type { RoundCause, RunEvent } from "./run-log.ts";

/** A pull request that merged, and when the log saw it. */
type SeenMerge = Readonly<{ url: string; at: number }>;

/** A held decision: the first line of what was added, why no round started, the merges since, and, for a run dismissed with a pull request open (`left`), that one and when. */
export type HeldDecision = Readonly<{ reason: string | null; why: string; atWork?: true; merges: readonly SeenMerge[]; left?: SeenMerge }>;

/** The held decision no event has ended (`open`), and those a queued run ended after a merge had passed them (`passed`). */
export type HeldDecisions = Readonly<{ open: HeldDecision | null; passed: readonly HeldDecision[] }>;

/** The causes of a `round` event that briefs no worker with a change of the Decisions. */
const BRIEFS_NO_WORKER: ReadonlySet<RoundCause> = new Set(["rereview", "talk", "standoff-planner", "cap-planner", "cycle-planner"]);

/** Whether `event` is a `round` whose worker is briefed with a change of the Decisions. */
export const briefsWorker = (event: RunEvent): boolean => event.kind === "round" && !BRIEFS_NO_WORKER.has(event.cause);

/** Whether `event` queued a run whose worker is given the ticket's present text. A `requeued` event marked `next` only stores a choice for a later round, and queues nothing. */
const queuesRun = (event: RunEvent): boolean => event.kind === "queued" || (event.kind === "requeued" && event.next !== true);

/** Whether `event` ends a held decision with nothing left to list: it was taken back, or a worker's round answers it. */
const answers = (event: RunEvent): boolean => (event.kind === "decision-held" && event.step === "cleared") || briefsWorker(event);

/** The causes of a `round` event whose round is a planner's. */
const PLANNERS_ROUNDS: ReadonlySet<RoundCause> = new Set(["standoff-planner", "cap-planner"]);

/** The held decisions of the ticket whose run log is `log`. */
export const heldDecisionsOf = (log: readonly RunEvent[]): HeldDecisions => withoutPlannerRequeues(log).reduce(walked, { open: null, passed: [] });

/** `log` without each `requeued` event that queued a planner's round again (HEY-380): no worker is given the ticket's text by one. */
function withoutPlannerRequeues(log: readonly RunEvent[]): readonly RunEvent[] {
  let isPlanning = false;
  return log.filter((event) => {
    if (event.kind === "round") isPlanning = PLANNERS_ROUNDS.has(event.cause);
    return !(isPlanning && event.kind === "requeued");
  });
}

/** `held` with `event` read into its open decision. */
function walked(held: HeldDecisions, event: RunEvent): HeldDecisions {
  const { open, passed } = held;
  if (event.kind === "decision-held" && event.step === "held") return { passed, open: { reason: event.reason, why: event.why, ...(event.atWork === undefined ? {} : { atWork: event.atWork }), merges: open?.merges ?? [] } };
  if (open === null) return held;
  if (event.kind === "dismissed") return event.left === undefined ? held : { passed, open: { ...open, left: { url: event.left, at: event.at } } };
  if (event.kind === "merged") return { passed, open: { ...open, merges: [...open.merges, { url: event.url, at: event.at }] } };
  if (queuesRun(event)) return { open: null, passed: open.merges.length > 0 ? [...passed, open] : passed };
  return answers(event) ? { open: null, passed } : held;
}
