// @ts-check
/** What a watch of one pull request's red checks comes to before anything is read, and the marks of a round's replies. */
import { workflowRunIdOf } from "../../../ci/newest-check-run.ts";
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { CheckHead } from "../../board-view/view-types-and-filters.ts";
import { checkStep } from "../../pr-state-machine/red-check-transitions.ts";
import type { CheckStep } from "../../pr-state-machine/red-check-transitions.types.ts";
import { isHeadBusy } from "../pool-cancelled-gate.ts";
import type { OpenPull, PullAnswer, RedsWatch } from "../pool-checks.types.ts";
import { UNANSWERED } from "./step-answer.ts";

/** The answer of a watch that reads nothing: a hold that waits for a newer run (`step`) is kept as `known` says it at `head`, so the card keeps its line. PURE. */
export const unreadAnswer = (step: CheckStep, known: CheckHead | undefined, head: string): PullAnswer =>
  (step.do === "wait" && known?.head === head && known.step === "not-ours" ? { lines: [], answer: known } : UNANSWERED);

/**
 * The step a watch of the pull request comes to. Before a log or a reply is read, and only where a newer run would hold it, the code host is asked whether one of the failing checks' workflows has a run going at the head (HEY-583).
 * @param watch the pool's context, the open pull request with what the board read of it, and the record the board holds for it at its head
 * @param watch.ctx the pool's context: the code host and the clock
 * @param watch.pull the open pull request, with what the board read of it
 * @param watch.known the record the board holds for the pull request at its head, if any
 * @param head the pull request's head commit
 */
export async function watchStep({ ctx: context, pull, known }: RedsWatch, head: string): Promise<CheckStep> {
  const { read } = pull;
  const watched = { on: "watch", read, now: context.now() } as const;
  const step = checkStep(known, watched);
  if (step.do === "read-replies" && context.repliesRead.has(repliesMark(pull, known))) return step;
  const held = checkStep(known, { ...watched, busy: true });
  if (actionOf(held) === actionOf(step)) return step;
  const jobs = failingJobsOf(read);
  const isHeld = jobs.length > 0 && await isHeadBusy(context, jobs, head);
  return isHeld ? held : step;
}

/** What `step` does once a rerun's pass, if it records one, is written. PURE. */
const actionOf = (step: CheckStep): CheckStep["do"] => (step.do === "record-pass" ? step.otherwise.do : step.do);

/** The job addresses of the failing checks of `read` that name a workflow run: a commit status names none, and is never held by a newer run. PURE. */
const failingJobsOf = (read: PullFeedback): string[] =>
  read.failures.flatMap(({ name, detailsUrl }) => (detailsUrl !== null && read.failing.includes(name) && workflowRunIdOf({ detailsUrl }) !== null ? [detailsUrl] : []));

/** What marks a round's replies as read: the pull request (`url`), its head (of `read`) and the failure the round answered, by its record `known`, so each round at a head has its own read (HEY-583). PURE. */
export const repliesMark = ({ url, read }: OpenPull, known: CheckHead | undefined): string => `${url}@${read.head}${known?.answeredTo === undefined ? "" : `@${known.answeredTo}`}`;
