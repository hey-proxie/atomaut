/**
 * Where the board took a fallback instead of parking: an idle run after its one resume (`idle-after-resume`), a changes-requested review that stood an hour with the worker idle (`standing-block`), a stacked round whose
 * blocker branch the board could not merge (`blocker-merge`), a planner's round that left no usable decision (`planner-no-decision`), an agent that stopped with no outcome file (`no-outcome`), and a planning run whose plan could not be attached: the tracker refused it or ran out of tries,
 * the planner wrote nothing, or the board refused it past the send-backs (`fresh-planner`, A11-492), and a run that ended Failed for a reason that is not a transient network error: a crash while starting, a reseat that
 * could not start Claude again, or a second loss in a restart (`failed-retry`, A11-494), and a worker's pane stopped on a dialog the board cannot classify (`unknown-dialog`, A11-496).
 */
export type FallbackSite = "idle-after-resume" | "standing-block" | "blocker-merge" | "planner-no-decision" | "no-outcome" | "fresh-planner" | "failed-retry" | "unknown-dialog";

/** What the board recorded of the agent it replaced with a fresh one (A11-490): why, and when the fresh run was queued. */
export type FreshAgent = Readonly<{ why: string; at: number }>;

/** What a ticket records of its fallbacks: the sites it has used, in the order it used them. */
export type Fallbacks = Readonly<{ fallbacks?: readonly FallbackSite[] }>;

/** What a fresh agent is queued with: the `site` it is the fallback of, `why` its brief gives, and the time `at` which it is queued. */
export type FreshRun = Readonly<{ site: FallbackSite; why: string; at: number }>;
