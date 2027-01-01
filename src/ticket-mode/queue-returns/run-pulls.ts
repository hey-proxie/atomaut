// @ts-check
/**
 * The merge queue's newest removal of a run's pull request, looked at before the queue's machine counts it (HEY-545, HEY-679): one its change did not cause is answered here, put back with no round and no rerun, and once its head's put-backs are spent only named.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { isUnreadable } from "../../lib/unreadable.ts";
import { timeOf } from "../../lib/values/time-of.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { ARM_CONFIRM_MS } from "../pr-state-machine/merge-queue-types.ts";
import { readRemovalFailure } from "./asks.ts";
import { putBackOf } from "./causes.ts";
import type { ReturnAsk, ReturnOutcome, RunAnswer, RunPull, RunRemoval, SparedOutcome } from "./queue-returns.types.ts";
import { judgeRemoval, keptReturn, returnToQueue } from "./returns.ts";
import { sparedOf } from "./spared.ts";
import { loadQueueReturns } from "./store.ts";
import { ownEjection } from "./unstarted.ts";

/** Look at the newest removal of `pull`, on the board `context`. A head held from the arm bot that the pull request has moved off is the machine's to release first. */
export async function answerRunRemoval(context: PoolContext, pull: RunPull): Promise<RunAnswer> {
  const found = removalToJudge(pull);
  if (found === null) return {};
  return await isLeftToMachine(context, found) ? {} : judged(context, found);
}

/** The `pull` with the removal of it that is looked at, by its head and queue as read and the record the run holds, or null when there is none. PURE. */
function removalToJudge(pull: RunPull): RunRemoval | null {
  const { read: { head, queue }, known } = pull;
  if (queue === undefined || head === null) return null;
  const isToRelease = known?.step === "held" && known.head !== head;
  const removal = isToRelease ? null : ownEjection(queue);
  return removal === null ? null : { ...pull, head, queue, removal };
}

/** Whether the pull request at `url`, at `head` and with `queue` as read, is queued again after a `removal` the board never looked at on `context`: the machine reads it as it did. */
async function isLeftToMachine(context: PoolContext, { url, head, queue, removal }: RunRemoval): Promise<boolean> {
  if (queue.queued !== true) return false;
  const kept = await keptReturn(context, url, head);
  return isUnreadable(kept) || kept.entry?.at !== removal.at;
}

/** Judge the removal of `found` on `context`, and answer it when its change did not cause it. */
async function judged(context: PoolContext, found: RunRemoval): Promise<RunAnswer> {
  const { url, head, removal } = found;
  const judgement = await judgeRemoval(context, { url, head, removal }, () => readRemovalFailure(context, url, removal));
  const spared = await sparedOf(context, { url, entry: judgement.entry });
  if (spared !== null) return { record: await returned(context, found, spared) };
  return judgement.read === undefined ? {} : { read: { at: removal.at, ...judgement.read } };
}

/** Put the pull request of `found` back, or not, by what is kept of its removal and why it is spared (`kept`), and give the record the run holds for it on `context`. A hold bars the ask. */
async function returned(context: PoolContext, found: RunRemoval, kept: Pick<ReturnAsk, "entry" | "spared">): Promise<QueueHead> {
  const { url, read, head, known, note } = found;
  const atHead = known?.head === head ? known : undefined;
  const barred = note ?? (atHead?.step === "held" ? "it is held from the arm bot" : undefined);
  const outcome = await returnToQueue({ context, url, read, ...kept, lead: `${found.entry.ticket.key}:`, ...(barred !== undefined && { barred }) });
  return returnedRecord(head, atHead, { outcome: stillOut(context, read, outcome), isOnHold: kept.spared.wait !== undefined });
}

/** `outcome`, or that the ask of it armed nothing: asked long enough ago on `context`'s clock, and the pull request is still out of the queue and not `armed`. It is not asked again, so it is left to a person. */
function stillOut(context: PoolContext, { armed }: PullFeedback, outcome: ReturnOutcome): ReturnOutcome {
  if (armed !== false || outcome.kind !== "asked") return outcome;
  if (context.now() - outcome.at < ARM_CONFIRM_MS) return outcome;
  return { kind: "waiting", words: outcome.words, why: `the arm bot was asked at ${timeOf(outcome.at)} and it is still out: queue it by hand` };
}

/** The record of a head (`head`) whose newest removal its change did not cause, by the `outcome`: the counts of the record `known` stand, since this removal is in none of them. One the default branch still holds back (`isOnHold`) leaves the step too, so a failure then judged the change's own is answered from where the head stood. PURE. */
function returnedRecord(head: string, known: QueueHead | undefined, { outcome, isOnHold }: SparedOutcome): QueueHead {
  const base: QueueHead = known ?? { head, step: "rearmed", removals: 0 };
  const rest = withoutKeys(base, "note", "refused", "retry", "rearmAskedAt");
  const step = isOnHold && known !== undefined && outcome.kind === "waiting" ? known.step : stepAfter(base.step, outcome);
  return outcome.kind === "queued" ? { ...rest, step } : { ...rest, step, note: `removed from the merge queue: ${noteOf(outcome)}` };
}

/** The step of the record after an outcome of `kind`, from `step`: a hold and a round started stand. PURE. */
function stepAfter(step: QueueHead["step"], { kind }: ReturnOutcome): QueueHead["step"] {
  if (step === "held" || step === "round") return step;
  return kind === "asked" || kind === "queued" ? "rearmed" : "named";
}

/** What the card says of `outcome` after "removed from the merge queue: ". PURE. */
function noteOf(outcome: ReturnOutcome): string {
  if (outcome.kind === "again") return `${outcome.words}; ${outcome.why}`;
  if (outcome.kind === "waiting") return `${outcome.words}; not queued again: ${outcome.why}`;
  return `${outcome.words}; the arm bot was asked to queue it again`;
}

/**
 * `read` without the removals the board put the pull request at `url` back after because its change did not cause them: they count toward no limit of this head's asks and removals. A record that cannot be read takes nothing out.
 * @param context the board
 */
export async function withoutReturned(context: PoolContext, url: string, read: PullFeedback): Promise<PullFeedback> {
  if (read.head === null || read.queue === undefined) return read;
  const after = await returnedAfter(context, url, read.head);
  if (after.length === 0) return read;
  return { ...read, queue: { ...read.queue, removals: read.queue.removals.filter(({ at }) => !after.includes(at)) } };
}

/** The removals of the pull request at `url` that its change did not cause at `head`, as the record of `context`'s board says. */
async function returnedAfter(context: PoolContext, url: string, head: string): Promise<readonly number[]> {
  const read = await attemptAsync(() => loadQueueReturns(context.settings.stateDir));
  const entry = read.ok ? read.value[url] : undefined;
  return entry?.head === head ? [...putBackOf(entry), ...(entry.excused ?? [])] : [];
}
