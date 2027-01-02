// @ts-check
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { ARM_WORKFLOW_PATH, MERGE_BOT_WORKFLOW_PATH, type PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { MergeFlow } from "../../../plugins/contracts/code-host/merge-queue.types.ts";
import { escalationReason } from "../../decisions/escalation.ts";
import { removalHold } from "../../queue-mends/held-removals.ts";
import { pullLabel } from "../pull-label.ts";
import type { QueueHead } from "../queue-head.types.ts";
import { openPulls, type PullHead, type ViewEntry } from "../view-types-and-filters.ts";
import { isParked } from "../waits/crashed-blockers.ts";
import type { HeadMark, MarkWatchFlow } from "./not-merging.types.ts";
import { isSpeakingOfMerge, notMergingPulls } from "./pull-readiness.ts";

/** How long a pull request may be approved and green, mergeable and out of the merge queue before the card says it is not merging. */
export const NOT_MERGING_MINUTES = 15;

/** How long it may be before the run reads Needs you, under the escalation list's access item. */
export const NOT_MERGING_NEEDS_YOU_MINUTES = 60;

const MINUTE_MS = 60_000;

/** Why a pull request is not merging when its repository has a merge flow and nobody armed it: the reason the board asks the arm bot on (HEY-56). */
export const NOT_ARMED_WHY = "auto-merge is not on for it, and it is not in the merge queue";

/** Whether more than {@link NOT_MERGING_MINUTES} minutes have passed from `since` to `now`. PURE. */
export const isPastNotMergingMinutes = (since: number, now: number): boolean => now - since > NOT_MERGING_MINUTES * MINUTE_MS;

/** What a card's line starts with while a pull request is not merging. */
export const NOT_MERGING_LABEL = "Approved, not merging";

/**
 * Whether a pull request is approved and out of the merge queue with no required check red, whatever its other checks say (A11-481): open, approved at its head, its red checks read and none red, not in conflict, and the host says it is not queued. A check
 * still running or never reported is allowed: an armed pull request that one keeps BLOCKED is the case `stuck.sh` was written for. A host that does not say whether it is queued (contract 1.24 and before) leaves this false. PURE.
 * @param head the pull request's head as the watch records it
 * @param read the host's read of the pull request
 */
const isApprovedOutOfQueue = (head: PullHead, read: PullFeedback): boolean =>
  read.state === "open" && head.review === "approved" && head.red?.length === 0 && !read.conflicting && read.queue !== undefined && !read.queue.queued;

/**
 * Whether a pull request is approved and green and nothing merges it, whatever GitHub says of `mergeable` at the moment: {@link isApprovedOutOfQueue}, and no required check running. A host that does not say whether it is queued leaves this
 * false: a pull request is not called stuck on a guess. PURE.
 * @param head the pull request's head as the watch records it
 * @param read the host's read of the pull request
 */
export const isApprovedUnqueued = (head: PullHead, read: PullFeedback): boolean => isApprovedOutOfQueue(head, read) && head.pending?.length === 0;

/**
 * Whether a pull request is approved and ready to merge and nothing is merging it: {@link isApprovedUnqueued} and mergeable. GitHub reads `mergeable` as unknown for a while after the base moves, so a read that is not mergeable but not in conflict
 * either neither starts the count nor ends it ({@link marksOf}). PURE.
 * @param head the pull request's head as the watch records it
 * @param read the host's read of the pull request
 */
export const isApprovedUnmerged = (head: PullHead, read: PullFeedback): boolean => isApprovedUnqueued(head, read) && read.mergeable;

/**
 * `owner/name` of a GitHub pull request's address, or null for any other. PURE.
 * @param url the pull request's address
 */
const repositoryOf = (url: string): string | null => /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/\d+\/?$/.exec(url)?.[1] ?? null;

/**
 * Whether the pull request changes the arm workflow's file or the merge bot's, and so may install the repository's merge flow. PURE.
 * @param read the host's read of the pull request
 */
const isTouchingFlowFile = (read: PullFeedback): boolean => read.files.includes(ARM_WORKFLOW_PATH) || read.files.includes(MERGE_BOT_WORKFLOW_PATH);

/**
 * Whether the repository has neither the arm workflow nor the merge bot on its default branch: a pull request that adds one gives it its FIRST merge flow. PURE.
 * @param flow the repository's merge flow, or null when the host could not say
 */
const hasNoFlowFile = (flow: MergeFlow | null): boolean => flow?.armWorkflow === false && flow.mergeBot === false;

/**
 * Whether a pull request that has been unmerged long enough is one the merge queue would take: it merges into the repository's default branch. A pull request stacked on another's branch waits on its base and is not stuck. Where the flow could
 * not be read the default branch is not known, and the pull request is called stuck as it was. PURE.
 * @param read the host's read of the pull request
 * @param flow the repository's merge flow, or null when the host could not say
 */
const isIntoDefaultBranch = (read: PullFeedback, flow: MergeFlow | null): boolean => flow === null || read.base === null || read.base === flow.defaultBranch;

/**
 * The stamp a head keeps or starts: kept from the last watch while the head is the same, else started now, and only from a read that is ready to merge.
 * @param mark the pull request's mark, with its head, its host read, the head the last watch recorded and the time of this watch
 */
const sinceOf = (mark: HeadMark): number | undefined =>
  mark.earlier?.head === mark.head.head && mark.earlier.unmergedSince !== undefined ? mark.earlier.unmergedSince : (isApprovedUnmerged(mark.head, mark.read) ? mark.now : undefined);

/**
 * The heads as the watch records them, each marked by what its read says (A11-291): `unmergedSince` while it is approved and green and nothing merges it (kept from `before` while the head and the reading stay, else `now`; a moment in which GitHub
 * does not know whether it is mergeable keeps it), `notMerging` once that has lasted {@link NOT_MERGING_MINUTES} and the pull request goes into the default branch, and `firstFlow` while an approved head adds the repository's first merge flow. A head the
 * read does not cover, or that is none of these, carries no mark. `armedBlockedSince` and `unarmedSince` (A11-481) are kept and dropped the same way, from {@link outOfQueueStampOf}. `flowOf` is asked only for a head that needs it, one head at a time. PURE apart from `flowOf`.
 * @param heads the heads of the run's pull requests, by address
 * @param reads the host's read of each pull request, by address
 * @param watch the last watch's heads, the time of this one, and the host's merge flow
 * @param watch.before the heads the last watch recorded, by address, if any
 * @param watch.now the time of this watch, in milliseconds
 * @param watch.flowOf asks the host for a repository's merge flow
 */
export async function markedHeads(heads: Readonly<Record<string, PullHead>>, reads: Readonly<Record<string, PullFeedback>>, watch: MarkWatchFlow): Promise<Readonly<Record<string, PullHead>>> {
  const { before, now, flowOf } = watch;
  const marked: Record<string, PullHead> = {};
  for (const [url, head] of Object.entries(heads)) {
    const read = reads[url];
    marked[url] = read === undefined ? withoutMarks(head) : { ...withoutMarks(head), ...(await marksOf({ url, head, read, earlier: before?.[url], now, flowOf })) };
  }
  return marked;
}

const withoutMarks = (head: PullHead): PullHead => withoutKeys(head, "unmergedSince", "notMerging", "firstFlow", "armedBlockedSince", "unarmedSince");

/**
 * The marks one head earns from this read (A11-291), and the stamp it keeps from the last watch.
 * @param mark the pull request's mark, with its address, head, host read, the head the last watch recorded, the time of this watch and the flow lookup
 */
async function marksOf(mark: HeadMark): Promise<Pick<PullHead, "unmergedSince" | "notMerging" | "firstFlow" | "armedBlockedSince" | "unarmedSince">> {
  const { url, head, read, now, flowOf } = mark;
  const repository = repositoryOf(url);
  const isFirstFlow = repository !== null && read.state === "open" && head.review === "approved" && isTouchingFlowFile(read) && hasNoFlowFile(await flowOf(repository));
  const first = { ...(isFirstFlow && { firstFlow: true as const }), ...(await outOfQueueMarkOf(mark)) };
  const since = isApprovedUnqueued(head, read) ? sinceOf(mark) : undefined;
  if (since === undefined) return first;
  if (repository === null || !isPastNotMergingMinutes(since, now)) return { unmergedSince: since, ...first };
  const flow = await flowOf(repository);
  return { unmergedSince: since, ...(isIntoDefaultBranch(read, flow) && { notMerging: whyNotMerging(repository, read, flow) }), ...first };
}

/**
 * Why an approved, green pull request is not merging, as far as it can be read: the repository has no merge flow (auto-merge not allowed, no arm workflow; or, for a private repository, no merge bot, and with one, that the bot has not merged it), else auto-merge is not on for the pull request, else it is armed but out of the queue, else
 * only that it is not in the queue. A private repository on GitHub Free has no merge queue, so its flow is the merge bot. `flow` is null when the host could not say. PURE.
 * @param repository the repository's owner and name
 * @param read the host's read of the pull request
 * @param flow the repository's merge flow, or null when the host could not say
 */
export function whyNotMerging(repository: string, read: PullFeedback, flow: MergeFlow | null): string {
  if (flow?.private === true && !(flow.autoMerge && flow.armWorkflow)) {
    return flow.mergeBot ? `the merge bot (${MERGE_BOT_WORKFLOW_PATH}) has not merged it` : `${repository} has no merge flow: no ${MERGE_BOT_WORKFLOW_PATH} (a private repository's flow is the merge bot)`;
  }
  const missing = [...(flow?.autoMerge === false ? ["auto-merge is not allowed"] : []), ...(flow?.armWorkflow === false ? [`no ${ARM_WORKFLOW_PATH}`] : [])];
  if (missing.length > 0) return `${repository} has no merge flow: ${missing.join(", ")}`;
  if (read.armed === false) return NOT_ARMED_WHY;
  return read.armed === true ? "auto-merge is on, but it is not in the merge queue" : "it is not in the merge queue";
}

/**
 * The out-of-queue stamp one head carries (A11-481): kept from the last watch while the head and the reading stay, else started now. Once it is older than {@link NOT_MERGING_MINUTES} the flow is asked, as the card's count asks it, and a pull
 * request stacked on another's branch, which waits on its base, loses it: its count starts again and never reaches `needs_attention`'s limit. PURE apart from `flowOf`.
 * @param mark the pull request's mark, with its address, head, host read, the head the last watch recorded, the time of this watch and the flow lookup
 */
async function outOfQueueMarkOf(mark: HeadMark): Promise<Pick<PullHead, "armedBlockedSince" | "unarmedSince">> {
  const { url, head, read, earlier, now, flowOf } = mark;
  const stamp = outOfQueueStampOf(head, read);
  if (stamp === null) return {};
  const since = (earlier?.head === head.head ? earlier[stamp] : undefined) ?? now;
  const repository = repositoryOf(url);
  if (repository !== null && isPastNotMergingMinutes(since, now) && !isIntoDefaultBranch(read, await flowOf(repository))) return {};
  return stamp === "armedBlockedSince" ? { armedBlockedSince: since } : { unarmedSince: since };
}

/**
 * Which out-of-queue stamp a read earns (A11-481): armed and BLOCKED, or not armed; none when the host does not say `armed`, or says armed without saying BLOCKED. PURE.
 * @param head the pull request's head as the watch records it
 * @param read the host's read of the pull request
 */
function outOfQueueStampOf(head: PullHead, read: PullFeedback): "armedBlockedSince" | "unarmedSince" | null {
  if (!isApprovedOutOfQueue(head, read)) return null;
  if (read.armed === true && read.blocked === true) return "armedBlockedSince";
  return read.armed === false ? "unarmedSince" : null;
}

/**
 * The line the card shows while a run's pull request is approved and not merging, one clause for each pull request that is, naming it, its head and the reason, or null when none is. A pull request of the run that is not stuck is not named, and
 * the run's status says Approved, not merging only when every open pull request is stuck. PURE.
 * @param entry the run's card entry
 */
export function notMergingLine(entry: ViewEntry): string | null {
  const stuck = isSpeakingOfMerge(entry) ? unheldStuck(entry) : [];
  return stuck.length === 0 ? null : `${NOT_MERGING_LABEL}: ${stuck.map(({ url, head, why }) => `${pullLabel(url)} at ${head.head.slice(0, 8)}, ${why}`).join("; ")}`;
}

/** The pull requests of `entry` that are not merging and are not held after their removals, whose card says what holds them (HEY-693). PURE. */
const unheldStuck = (entry: ViewEntry) => notMergingPulls(entry).filter(({ url }) => heldRemovals(entry, url) === undefined);

/**
 * The record of the hold after removals on the pull request at `url` while it is at the head the hold is of, or undefined: a push since has lifted it, and one whose label could not be put on holds nothing. PURE.
 * @param entry the run's card entry
 * @param url the address of the pull request
 */
export function heldRemovals(entry: ViewEntry, url: string): QueueHead | undefined {
  const found = removalHold(entry.queueHeads?.[url]);
  const record = found?.held === false ? undefined : found;
  const head = entry.pullHeads?.[url]?.head;
  const isAtItsHead = head === undefined || head === record?.head;
  return isAtItsHead ? record : undefined;
}

/**
 * The note a finished run's `mergeNote` should hold for its pull requests' merge, or null: a merge flow's first install comes first, since it needs a person at once. PURE.
 * @param entry the run's card entry
 * @param now the time of this watch, in milliseconds
 */
export const mergeNote = (entry: ViewEntry, now: number): string | null => firstFlowNote(entry) ?? stuckForAnHourNote(entry, now);

/**
 * The note for a finished run that is not parked and has an open pull request approved and green that nothing has merged for more than {@link NOT_MERGING_NEEDS_YOU_MINUTES} minutes, one sentence for each such pull request naming it, its head and the
 * reason, under the escalation list's access item; null when none has. One held after its removals from the merge queue is left out (HEY-693): its card says what holds it, and no person is asked about money or access. The minutes are not written in it, so the note is the same on every watch and the queue is not rewritten for a clock. The note is a note on the run, not a change of its work, so the board still watches the pull request and answers its feedback. PURE.
 * @param entry the run's card entry
 * @param now the time of this watch, in milliseconds
 */
export function stuckForAnHourNote(entry: ViewEntry, now: number): string | null {
  if (!isSpeakingOfMerge(entry) || isParked(entry)) return null;
  const limit = NOT_MERGING_NEEDS_YOU_MINUTES * MINUTE_MS;
  const stuck = unheldStuck(entry).filter(({ head }) => head.unmergedSince !== undefined && now - head.unmergedSince > limit);
  return stuck.length === 0 ? null
    : escalationReason("access", stuck.map(({ url, head, why }) => `${pullLabel(url)} has been approved at \`${head.head.slice(0, 8)}\` with green checks for more than ${NOT_MERGING_NEEDS_YOU_MINUTES} minutes and is not merging (${why}): a person decides`).join("; "));
}

/**
 * The note for a finished run that is not parked, one sentence for each pull request that is the first install of a merge flow and is approved (A11-291): nothing can arm it, so a person merges it, and the board says so the day it is approved. Under the
 * escalation list's access item, which a merge flow's token and rules are. Null when none is, and while the run's ticket has Decisions no round has answered (`decisionsPending`, A11-305): the pull request is about to change, so a person is not asked to merge
 * it yet (a round the board has queued or is running holds no note either, since a note is written only over a finished run). PURE.
 * @param entry the run's card entry
 */
export function firstFlowNote(entry: ViewEntry): string | null {
  if (!isSpeakingOfMerge(entry) || isParked(entry) || entry.decisionsPending !== undefined) return null;
  const installs = openPulls(entry).flatMap(({ url }) => (entry.pullHeads?.[url]?.firstFlow === true ? [url] : []));
  return installs.length === 0 ? null : escalationReason("access", installs.map((url) => `${pullLabel(url)} adds ${repositoryOf(url) ?? "this repository"}'s first merge flow (${ARM_WORKFLOW_PATH} or ${MERGE_BOT_WORKFLOW_PATH}), so no bot exists to merge it: a person merges it`).join("; "));
}
