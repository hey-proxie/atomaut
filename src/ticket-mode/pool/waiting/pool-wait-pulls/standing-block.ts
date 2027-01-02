// @ts-check
/**
 * A review asking for changes that has stood too long with its worker idle: one fresh agent, then a person, unless the run's declared wait holds it off (HEY-495).
 */

import { pullLabel } from "../../../board-view/pull-label.ts";
import { escalationReason } from "../../../decisions/escalation.ts";
import { replyingAccounts } from "../../../pool-checks/pool-checks/unrelated-reply.ts";
import { freshAgentOnce } from "../../../pool-resume/pool-fresh-agent.ts";
import { utcClock } from "../../../pool-resume/resume-prompt.ts";
import { end } from "../../../pool-settle/run-end.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import { recordReviewWait } from "../../../queue/waits/queue-wait-pulls.ts";
import { countWait, declaredWait, movesSpent, restartedCount } from "../../../review-waits/review-waits.ts";
import { isBoardsOwnComment } from "../../../round-limits/standoff-words.ts";
import type { FedTrouble } from "../../../wait-on/index.types.ts";
import { isAskingForChanges,WAITED_BLOCK_MINUTES } from "../../../wait-on/wait-pulls.ts";
import type { PullTrouble } from "../../../wait-on/wait-pulls.types.ts";
import type { PoolContext } from "../../pool-context.types.ts";
import { isSameRun, runMembers, updateEach } from "../../pool-state.ts";
import type { KeptReviewWait, Troubles } from "../pool-wait-pulls.types.ts";
import type { DeclaredMove, JudgedRun, ReplyAnswer, StandingBlockGiven, StandingPull } from "./standing-block.types.ts";
import { isStillWaiting } from "./still-waiting.ts";

/** A minute, in milliseconds. */
const MINUTE_MS = 60_000;

/**
 * Give the run one fresh agent when a review has stood too long with its worker idle, or end it `needs-human` once that agent has failed too.
 * @param options what the read of the pass found
 * @param options.context the pool's context
 * @param options.entry the running run
 * @param options.troubles the read of the run's pull requests
 * @param options.fed what the board records for each pull request after this pass
 * @returns whether the run was given a fresh agent or ended
 */
export async function endOnStandingBlock({ context, entry, troubles, fed }: StandingBlockGiven): Promise<boolean> {
  const judged = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key)?.working;
  const block = await standingBlock({ context, entry, troubles, fed });
  const current = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  if (block === null || current === undefined || !isSameWaitingRun(context, { read: entry, judged }, current)) return false;
  if (!freshAgentOnce(context, current, { site: "standing-block", why: block })) end(context, current, { kind: "needs-human", reason: escalationReason(undefined, block) });
  return true;
}

/**
 * Whether `current` is still the run that was read, still waits, and has stayed idle on the note that was judged: asking for its replies takes a while, in which its worker may be woken or write a newer outcome.
 * @param context the pool's context
 * @param before the run as it was judged
 * @param before.read the run whose pull requests were read
 * @param before.judged its note before the judgement
 * @param current the run as the store now has it
 */
const isSameWaitingRun = (context: PoolContext, { read, judged }: JudgedRun, current: Entry): boolean =>
  isSameRun(context, read) && isStillWaiting(context, current) && judged?.at === current.working?.at && judged?.idleSince === current.working?.idleSince;

/**
 * Why a standing review is a person's: the first pull request whose changes-requested review has stood for {@link WAITED_BLOCK_MINUTES} minutes with the worker idle and no declared wait holding it off, with what was done about it. Null while none has.
 * @param given what the read of the pass found
 * @param given.context the pool's context
 * @param given.entry the running run
 * @param given.troubles the read of the run's pull requests
 * @param given.fed what the board records for each pull request
 */
async function standingBlock(given: StandingBlockGiven): Promise<string | null> {
  for (const [url, trouble] of given.troubles.found) {
    const reason = await unheldReason(given, url, trouble);
    if (reason !== null) return reason;
  }
  return null;
}

/**
 * Why the standing review of one pull request is a person's, or null while it has not stood long enough or the run's declared wait holds it off.
 * @param given what the read of the pass found
 * @param given.context the pool's context
 * @param given.entry the running run
 * @param given.troubles the read of the run's pull requests
 * @param given.fed what the board records for each pull request
 * @param url the pull request
 * @param trouble the trouble found for it
 */
async function unheldReason({ context, entry, troubles, fed }: StandingBlockGiven, url: string, trouble: PullTrouble): Promise<string | null> {
  const record = fed[url];
  if (!isStandingSince(trouble, record, context.now())) return null;
  const added = await standingAddition(context, entry, { url, reads: troubles.reads });
  return added === null ? null : `${standingReason(url, record)}${added}`;
}

/**
 * Whether the run's declared wait holds off the standing review of one pull request (HEY-495).
 * @param context the pool's context
 * @param started the run whose pull requests were read
 * @param standing the pull request whose review stands
 * @param standing.url its address
 * @param standing.reads what was read of the run's pull requests
 * @returns null while the wait holds it off, else what the standing reason adds: nothing, or that the run has used its moves
 */
async function standingAddition(context: PoolContext, started: Entry, { url, reads }: StandingPull): Promise<string | null> {
  const entry = context.store.get().entries.find((each) => each.ticket.key === started.ticket.key);
  const wait = entry?.working === undefined ? null : declaredWait(entry.working, blockedPulls(reads), context.now());
  if (entry === undefined || wait === null) return "";
  return countMove(context, entry, { url, head: reads.get(url)?.head ?? "", wait });
}

/**
 * The open pull requests that now have a review asking for changes.
 * @param reads what was read of the run's pull requests
 */
const blockedPulls = (reads: Troubles["reads"]): string[] => [...reads].filter(([, read]) => read.state === "open" && isAskingForChanges(read)).map(([url]) => url);

/**
 * Count the move of a wait that would hold a standing review off, and keep the count. A worker's reply, asked for only once the moves are spent, starts it over.
 * @param context the pool's context
 * @param entry the run that declared the wait
 * @param move the wait and the pull request it holds off
 * @param move.url the pull request
 * @param move.head the head the review stands on
 * @param move.wait the declared wait
 * @returns null while the wait holds the review off, or the replies could not be read; else that the run has used its moves
 */
async function countMove(context: PoolContext, entry: Entry, { url, head, wait }: DeclaredMove): Promise<string | null> {
  const at = context.now();
  const declared = { head, until: wait.until };
  const { allowed, record } = countWait(entry.reviewWaits?.[url], declared, at);
  const answer = allowed ? "not-needed" : await readReplyAnswer(context, url, record.since);
  if (answer === "unknown") return null;
  if (answer === "not-replied") return movesSpent(wait);
  keepReviewWait(context, entry, { url, wait: answer === "replied" ? restartedCount(declared, at) : record });
  return null;
}

/**
 * What the code host says of a comment by the worker on the pull request since `since`: it replied, it did not, or it is not known because the host could not be asked.
 * @param context the pool's context
 * @param url the pull request
 * @param since when the count of moves began
 */
async function readReplyAnswer(context: PoolContext, url: string, since: number): Promise<ReplyAnswer> {
  const self = context.ownLogin.value;
  if (self === null || typeof context.codeHost.readReplies !== "function") return "not-replied";
  context.codeHost.refreshPull?.(url);
  const replies = await context.codeHost.readReplies(url, { since, authors: await replyingAccounts(self) });
  if (replies === null) return "unknown";
  return replies.some(({ text }) => !isBoardsOwnComment(text)) ? "replied" : "not-replied";
}

/**
 * Keep the count of the run's moves for one pull request on every ticket of the run, writing only what changed.
 * @param context the pool's context
 * @param entry the running run
 * @param counted the pull request and its count
 * @param counted.url the pull request
 * @param counted.wait the count
 */
function keepReviewWait(context: PoolContext, entry: Entry, { url, wait }: KeptReviewWait): void {
  if (!isSameRun(context, entry) || JSON.stringify(entry.reviewWaits?.[url]) === JSON.stringify(wait)) return;
  updateEach(context, runMembers(context, entry), (queue, key) => recordReviewWait(queue, key, { url, wait }));
}

/**
 * Whether a review asking for changes has stood for {@link WAITED_BLOCK_MINUTES} minutes since the board first saw it.
 * @param trouble the trouble found now
 * @param record what the board recorded for the pull request, if anything
 * @param now the time now, in milliseconds
 */
function isStandingSince(trouble: PullTrouble, record: FedTrouble | undefined, now: number): record is FedTrouble {
  if (record === undefined || !trouble.changes) return false;
  return now - record.since >= WAITED_BLOCK_MINUTES * MINUTE_MS;
}

/**
 * What the standing block of one pull request says, with what was done about it.
 * @param url the pull request
 * @param record what the board recorded for the pull request
 */
function standingReason(url: string, record: FedTrouble): string {
  const done = record.told === undefined ? `its worker could not be told (${record.refusal ?? "its prompt was refused"})` : `its worker was told at ${utcClock(record.told)} and has not pushed`;
  return `${pullLabel(url)} has had a review asking for changes since ${utcClock(record.since)}, and the run is idle waiting on it: ${done}`;
}
