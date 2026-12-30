/**
 * A merged step frees the ticket that waits for its branch (HEY-530). After the merge there is no open pull request to build on, and the blocker's run holds while it is live or has steps left, so nothing else let the waiting ticket go.
 */
import { isBroken, isWaitingToMerge } from "../../board-view/pull-status-and-notes/blocker-facts.ts";
import { parsePull } from "../../board-view/pull-url.ts";
import { currentStepOf, earlierPullsOf } from "../../board-view/steps/plan-steps.ts";
import { stepNamed } from "../../board-view/steps/plan-steps/declaration.ts";
import { isStoppedFor, repositoryOf } from "../../board-view/waits-on.ts";
import { runPullUrls } from "../merge/queue-declarations.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { replace } from "../queue-entries-and-outcomes.ts";
import type { StepWait } from "./queue-step-release.types.ts";

/**
 * Releases, on each queued run of `queue`, each blocker whose current step has merged, in the run's own record (`brokenBlockers`), so it holds when the blocker is queued for its next step. `now` is when. PURE.
 */
export function releaseMergedSteps(queue: Queue, now: number): Queue {
  let next = queue;
  const queued = queue.entries.filter((entry) => entry.phase === "queued");
  for (const waiting of queued) {
    const released = releasedOf(waiting, queue.entries).map((wait) => ({ key: wait.blocker.key, reason: releaseReason(wait), since: now, by: "step" as const }));
    if (released.length > 0) next = replace(next, waiting.ticket.key, (entry) => ({ ...entry, brokenBlockers: [...(entry.brokenBlockers ?? []), ...released] }));
  }
  return next;
}

/** The waits of `waiting` on a step that has merged, over the runs `entries`. PURE. */
function releasedOf(waiting: Entry, entries: readonly Entry[]): StepWait[] {
  const waits = (waiting.blockers ?? []).map((blocker) => stepWaitOf(waiting, blocker, entries));
  return waits.filter((wait) => wait !== null && isStepMerged(wait)) as StepWait[];
}

/** The wait of `waiting` on the step of `blocker`'s run among `entries`, or null for a blocker whose run is on no step or has not started, or one the run waits for whole. PURE. */
function stepWaitOf(waiting: Entry, blocker: StepWait["blocker"], entries: readonly Entry[]): StepWait | null {
  if (isBroken(waiting, blocker) || isWaitingToMerge(waiting, blocker) || isStoppedFor(waiting, blocker)) return null;
  const run = entries.find((entry) => entry.ticket.key === blocker.key);
  if (run === undefined || run.phase === "queued") return null;
  const step = currentStepOf(run);
  return step === null ? null : { waiting, blocker, run, step };
}

/** Whether every pull request of the blocker's step in `wait` has merged or closed, one of them merged in the waiting run's repository. PURE. */
function isStepMerged(wait: StepWait): boolean {
  const states = wait.blocker.pulls ?? {};
  const urls = stepPullsOf(wait);
  const repository = repositoryOf(wait.waiting);
  return urls.every((url) => states[url] === "merged" || states[url] === "closed")
    && urls.some((url) => states[url] === "merged" && parsePull(url)?.repo === repository);
}

/** The pull requests of the step the `run` of the `blocker` is on: its own and those the waiting run read of the blocker, less the earlier steps' and parts'. PURE. */
function stepPullsOf({ run, blocker }: StepWait): string[] {
  const earlier = earlierPullsOf(run);
  return [...new Set([...runPullUrls(run), ...Object.keys(blocker.pulls ?? {})])].filter((url) => !earlier.has(url));
}

/** The words the card says after the blocker's key, of the `step` of its `run` that merged. PURE. */
function releaseReason({ run, step }: StepWait): string {
  const of = run.planSteps ?? stepSizeOf(run);
  return `step ${step}${of === undefined ? "" : ` of ${of}`}, whose branch it waited for, has merged`;
}

/** The size of the plan the `run` is on, as its record, its part or its words give it. PURE. */
const stepSizeOf = (run: Entry): number | undefined => run.steps?.[0]?.of ?? run.continues?.part?.of ?? (run.partial === undefined ? undefined : stepNamed(run.partial)?.of);
