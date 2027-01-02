// @ts-check
/**
 * What the board does about a removal from the merge queue is decided by queueStep in pr-state-machine/, which reads nothing; this module makes the reads, reruns, arm bot asks and label calls that queueStep names.
 */
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { generatedOf } from "../generated-files/read.ts";
import { holdNoteOf } from "../merge-holds/person.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { queueStep } from "../pr-state-machine/merge-queue-transition.ts";
import type { QueueEvent, QueuePull, QueueStep } from "../pr-state-machine/merge-queue-types.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { afterRelease } from "../queue-mends/watch-release.ts";
import type { RunAnswer } from "../queue-returns/queue-returns.types.ts";
import { answerRunRemoval } from "../queue-returns/run-pulls.ts";
import type { AnswerPullInput, Gathered, MachineInput, PendingStep, Pull, PullAnswer, QueueAnswer, QueueStepInput } from "./pool-merge-queue.types.ts";
import { queuePullOf } from "./pool-merge-queue/machine-pull.ts";
import { performQueueStep } from "./pool-merge-queue/queue-effects.ts";
import { briefOf, repositoryOfPull } from "./pool-merge-queue/round-briefs.ts";
export { HOLD_AFTER, MAX_REARMS } from "../pr-state-machine/merge-queue-types.ts";

/**
 * Answer the merge queue's removals of a finished run's open pull requests (A11-264): each pull request the queue removed since its head last moved, at a head the board has not answered. A removal for failed checks is briefed with the failing job and step and their error
 * lines from the `merge_group` run; a conflict is briefed as a conflict; any other reason is named on the card. The pull requests that are no longer open, and the heads a pull request has moved off, are dropped from the record, and the hold from the arm bot is lifted for a head that moved.
 * The effects are the reads of the run and the logs, and the label; the record is returned, for the caller to write with the round it queues.
 * The merge queue runs the checks on the result of merging the pull request into its base, so a check that came with another pull request fails only there, and answerChecks never sees it.
 * @param context the pool's context, with its code host and settings
 * @param entry the finished run whose removals are answered
 * @param open the open pull requests of the run
 */
export async function answerQueue(context: PoolContext, entry: Entry, open: readonly Pull[]): Promise<QueueAnswer> {
  let gathered: Gathered = { feedback: [], conflict: [], heads: {}, withoutRound: {} };
  for (const pull of open) {
    const answer = await answerPull(context, entry, { pull, kept: entry.queueHeads?.[pull.url] });
    gathered = addPullAnswer(gathered, pull.url, answer);
  }
  return { feedback: gathered.feedback.length === 0 ? null : gathered.feedback.join("\n"), conflict: gathered.conflict.length === 0 ? null : gathered.conflict.join("\n"), heads: gathered.heads, withoutRound: gathered.withoutRound };
}

function addPullAnswer(gathered: Gathered, url: string, answer: PullAnswer): Gathered {
  if (answer.feedback !== undefined) gathered.feedback.push(answer.feedback);
  if (answer.conflict !== undefined) gathered.conflict.push(answer.conflict);
  const asRecord = answer.record === undefined ? {} : { [url]: answer.record };
  return {
    feedback: gathered.feedback,
    conflict: gathered.conflict,
    heads: { ...gathered.heads, ...asRecord },
    withoutRound: { ...gathered.withoutRound, ...(answer.feedback === undefined && answer.conflict === undefined && asRecord) },
  };
}

/**
 * The answer for one open pull request, given the record the entry has `kept` for it: the machine's steps, made one after the other until it answers, each step's lines logged first. A held one is not answered (HEY-305): nothing is asked of the arm bot, so none of its counts is spent, and no round is started for a removal somebody made on purpose.
 * @param context the pool's context, with its settings and code host
 * @param entry the finished run the pull request is in
 * @param target the open pull request, and the record the entry holds for it, if any
 * @param target.pull the open pull request
 * @param target.kept the record the entry holds for the pull request, if any
 */
async function answerPull(context: PoolContext, entry: Entry, { pull, kept }: AnswerPullInput): Promise<PullAnswer> {
  const recorded = kept?.holding === undefined ? kept : kept.holding.before;
  const { read, known } = await afterRelease(context, { url: pull.url, read: pull.read, known: recorded });
  const note = holdNoteOf(context.settings.stateDir, pull.url);
  const unstarted = await answerRunRemoval(context, { entry, url: pull.url, read, known, note });
  if (note !== null) return { record: heldRecord(pull, note, known) };
  if (unstarted.record !== undefined) return { record: unstarted.record };
  return machineAnswer(context, entry, { pull: { url: pull.url, read }, known, read: unstarted.read });
}

/** The answer of the queue's machine for `pull` of the run `entry` on `context`, its steps made one after the other: `known` is the record the run holds for it, and `read` the run already read for its newest removal. */
async function machineAnswer(context: PoolContext, entry: Entry, { pull, known, read }: MachineInput): Promise<PullAnswer> {
  const seen = await queuePullOf(context, entry, pull);
  let step = nextQueueStep(entry, seen, { on: "watch", known });
  for (;;) {
    if (step.do === "answer") return { ...briefOf(pull, step.round, generatedOf(context, repositoryOfPull(entry, pull))), record: step.record };
    step = nextQueueStep(entry, seen, await performQueueStep(context, entry, { url: pull.url, removals: seen.read.queue?.removals ?? [], step: withRead(step, read) }));
  }
}

/** `step`, with the run already `read` for its removal, so that one removal is read once. */
function withRead(step: PendingStep, read: RunAnswer["read"]): QueueStepInput["step"] {
  const isReading = step.do === "read-failure" || step.do === "read-jobs";
  return isReading && read?.at === step.removal.at ? { ...step, read } : step;
}

function nextQueueStep(entry: Entry, seen: QueuePull, event: QueueEvent): QueueStep {
  const step = queueStep(seen, event);
  const says = step.say ?? [];
  for (const line of says) log(`${entry.ticket.key}: ${line}`);
  return step;
}

/**
 * The record that puts the `note` of a hold on the card of the pull request `read`, keeping the one the board had (`before`) for when nothing holds it. PURE.
 * @param pull the open pull request
 * @param pull.read what the watch read of it
 * @param note the reason the pull request is held
 * @param before the record the board had for it, if any
 */
const heldRecord = ({ read }: Pull, note: string, before: QueueHead | undefined): QueueHead =>
  ({ head: read.head ?? "", step: "named", removals: before?.removals ?? 0, note, holding: before === undefined ? {} : { before } });
