/** When a claim's stall clock starts and which merged pull request counts as its holder's landed work: the claim record, the session label's date and the holder's comments. */

import { CLAIM_RECORD_MARKER } from "../../claims/claim-labels.ts";
import type { ClaimRecord, RowComment } from "../../claims/claim-record.ts";
import type { LabelEvent } from "../../claims/claim-provenance.ts";
import { decidedBy } from "../../decisions/decided-by.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { subjectMention } from "../../review/review-attribution.ts";
import { PluginActivationRefusal } from "../../plugins/code-host-slot.ts";
import { rows } from "../../plugins/rows.ts";
import { ownsPr } from "../../pulls/pr-ownership.ts";
import type { ClaimInput, MergedPr } from "./claim-types.ts";
import type { HostReads } from "./git-reads.ts";
import { STALL_INTERVAL_MS } from "./stall-constants.ts";

/** @param times @returns {number | null} */
export function latest(times: (number | null)[]): number | null {
  const known = times.filter((t) => t !== null);
  return known.length === 0 ? null : Math.max(...(known as number[]));
}

/**
 * When the claimant last commented on the row after the claim: a comment newer than the record that is not itself a record, and that is
 * EITHER by the claim record's own account OR marked `decided-by` the holder's own session. `null` for none.
 *
 * THE MARKER IS HOW A HOLDER'S COMMENT IS RECOGNISED WHEN THE ACCOUNTS DIFFER (agent-org#913, class `claimed-worker-stalled`, a11ign#4892): the claim
 * record is posted by the scheduler's account and the worker comments as the workers' account (#793), so the account test alone read no worker
 * comment as a move, and a worker whose whole deliverable was a comment was nudged and then released for work that had finished.
 *
 * KNOWN LIMIT, STATED: two sessions on one account (the workers' account, the leads' account) are one author. A comment by `product-manager`
 * on a row held by a leads-account seat therefore counts as a move by the ACCOUNT test, marker or not. That reads MORE movement than there is,
 * which fires the nudge later and never earlier -- the direction `STALL_INTERVAL_MS` already chose. A marker naming another session does not
 * COUNT by itself (it is not this holder's) but is not subtracted from the account test either: the role is a herdr workspace label and
 * need not be the session's name, so subtracting it could read a holder's own comment as silence.
 *
 * @param comments the row's comments
 * @param record the claim record the comments are read against
 * @param session the claimant's session, the one the marker must name
 */
export function commentMove(comments: RowComment[], record: ClaimRecord, session: string): number | null {
  const later = comments.filter((comment) => isHolderProse(comment, record, session))
    .map((comment) => Date.parse(String(comment.createdAt ?? "")))
    .filter((at) => !Number.isNaN(at) && at > record.at);
  return later.length === 0 ? null : Math.max(...later);
}

function isHolderProse(comment: RowComment, record: ClaimRecord, session: string): boolean {
  const ownAccount = record.author !== null && comment.author?.login === record.author;
  if (!ownAccount && decidedBy(comment.body) !== session) return false;
  return !String(comment.body ?? "").includes(CLAIM_RECORD_MARKER);
}

/**
 * (#4789) THE MERGED PULL REQUEST THAT COUNTS AS THIS HOLDER'S LANDED WORK, anchored to when THIS session took the row and not only to the newest claim
 * record. A hand-started engineer writes no record, so the newest one is the PREVIOUS holder's, and a pull request that merged for that holder read as
 * the new one's work: a11ign#4524's `worker-4524` was released four minutes after its start for agent-org#562, merged ten hours before it.
 *
 * A merge counts only if it is after the record AND after the newest `labeled` event of `session:<session>`. The record is applied first (`fromRecord`), and
 * since that is the older anchor whenever a claim was made by `row-claim`, the label is only ever the stricter of the two for a hand start. A caller that
 * gives no `labelEvents` seam keeps the record alone; a seam that cannot answer, or an answer with no such event, gives `held`: the reason a merge that
 * counts from the record is NOT taken, which fails toward not releasing -- a release closes the holder's workspace, and the work is kept either way.
 * @param given the merged pull requests, the claimant, the claim record, the reads and the label reader
 * @param given.merged the merged pull requests of the home repository and the others
 * @param given.claimant the claim the pull requests are read against
 * @param given.record the claim record the merge must come after
 * @param given.io the host reads
 * @param given.labelledAt the reader of when the session label was added, or null when it cannot be read
 */
export function landedWork({ merged, claimant, record, io, labelledAt: labelledAtOf }: { merged: (MergedPr & { repoKey?: string; })[]; claimant: import("../../pulls/pr-ownership.types.ts").Claim; record: ClaimRecord; io: HostReads; labelledAt: () => number | null; }): { merged: ReturnType<typeof newestMergedAfter>; held: string | null; } {
  const fromRecord = newestMergedAfter(merged, claimant, record.at);
  if (fromRecord === null || io.labelEvents === undefined) return { merged: fromRecord, held: null };
  const labelledAt = labelledAtOf();
  if (labelledAt === null) {
    return { merged: null, held: `${prMention(fromRecord.number, fromRecord.repoKey)} merged after the claim record, but when ${SESSION_PREFIX}${claimant.session} was added to #${claimant.row} could not be read, so it is not taken as this holder's landed work` };
  }
  return { merged: newestMergedAfter(merged, claimant, labelledAt), held: null };
}

/**
 * (#612) WHEN THIS HOLDER'S STALL CLOCK STARTS: the later of the newest claim record and the newest `labeled` event of its `session:` label. A hand
 * start writes no record, so the newest one is the PREVIOUS holder's, and a session started ten hours after it had ten idle hours at its first tick:
 * nudged at once, and released after the grace if it had not moved. #4789 anchored a merged pull request the same way; this is the clock's half.
 * A claim by `row-claim` (record and label together) reads exactly as before, the record being the later or the same.
 *
 * THE SEAM IS ASKED ONLY WHEN THE LABEL COULD MOVE THE ANSWER: a record younger than the stall interval is still inside `moving` whatever the label says,
 * so a quiet org spends no call. A caller that gives no `now` or no `labelEvents` seam keeps the record. A label time that cannot be read keeps the
 * record's too, never a later or an earlier one (a refused read is not a reason to nudge SOONER), and `held` says why so the tick can.
 * @param args @returns {{ at: number, held: string | null }}
 * @param args.record the ClaimRecord
 * @param args.input the ClaimInput
 * @param args.io the HostReads
 * @param args.labelledAt the function
 */
export function claimClock({ record, input, io, labelledAt }: { record: ClaimRecord; input: ClaimInput; io: HostReads; labelledAt: () => number | null; }): { at: number; held: string | null; } {
  if (io.labelEvents === undefined || input.now === undefined) return { at: record.at, held: null };
  if (input.now - record.at < (input.intervalMs ?? STALL_INTERVAL_MS)) return { at: record.at, held: null };
  const at = labelledAt();
  if (at === null) {
    return { at: record.at, held: `when ${SESSION_PREFIX}${input.session} was added to #${input.row} could not be read, so the stall clock starts at the claim record` };
  }
  return { at: Math.max(record.at, at), held: null };
}

/**
 * When `session:<session>` was last ADDED to a row, from its label events, or `null` when that cannot be said: a read that was refused, or a history
 * with no such `labeled` event (never "the beginning of time", which would count every earlier merge). The newest wins, so a label taken off and put
 * back dates the holder who has it now.
 * @param events the row's label events, or null when they could not be read
 * @param session the session whose label is dated
 */
export function sessionLabelAddedAt(events: LabelEvent[] | null, session: string): number | null {
  if (events === null) return null;
  const label = `${SESSION_PREFIX}${session}`;
  const times = events.filter((e) => e.event === "labeled" && e.label === label).map((e) => Date.parse(e.at)).filter(Number.isFinite);
  return times.length === 0 ? null : Math.max(...times);
}

/** The bound on the one `gh` call that reads a row's label events: a call that hits it is a read that failed, which {@link readLabelEvents} turns into `null` and never into "no events". */
const LABEL_EVENTS_TIMEOUT_MS = 20_000;

/**
 * A row's label events, or `null` for any read that did not answer in full. One REST call, made only for a claim with a merged pull
 * request of its own after the record, so a quiet org spends none (and the REST core pool, not GraphQL's). The code host asks (`labelEventsOf`); this
 * keeps the bound on the call and the rule that a read which will not answer is `null`. A code host that serves no rows is refused by name, not read as a failed call.
 * @param row the row's issue number
 * @param repo `owner/repo` of the tracker, whose issue numbers the row is
 * @param run the caller's own executor, which throws when `gh` refuses
 */
export function readLabelEvents(row: number, repo: string, run?: (args: string[]) => string): LabelEvent[] | null {
  try {
    return rows().labelEventsOf({ repo, row, run: run ?? ((args) => rows().gateRun({ timeoutMs: LABEL_EVENTS_TIMEOUT_MS, capture: true })(args)) });
  } catch (error) {
    if (error instanceof PluginActivationRefusal) throw error;
    return null;
  }
}

/**
 * The newest pull request MERGED that the claimant owns (`ownsPr`) after `since`, or `null`: a merge before this claim is another instance's work on the row,
 * and that is a question about TIME, so it stays here and not in the ownership test.
 * @param merged the merged pull requests to search, with their repository keys when they have them
 * @param claimant the claim whose ownership a pull request must match
 * @param since the time after which a merge counts
 */
function newestMergedAfter(merged: (MergedPr & { repoKey?: string; })[], claimant: import("../../pulls/pr-ownership.types.ts").Claim, since: number): { number: number; mergedAt: string; repoKey?: string; headRefName?: string; } | null {
  const after = merged.filter((p) => ownsPr(claimant, p) !== null && Date.parse(String(p.mergedAt ?? "")) > since);
  const [newest] = after.sort((a, b) => Date.parse(String(b.mergedAt)) - Date.parse(String(a.mergedAt)));
  return newest === undefined ? null : { number: newest.number, mergedAt: String(newest.mergedAt), repoKey: newest.repoKey, headRefName: newest.headRefName };
}

/**
 * (#3076) A PULL REQUEST'S NUMBER AS A PERSON READS IT: `#38` for the home repository, `agent-org#38` for another tracked one, because `#38` alone
 * opens the home repository's. Every spelling of a release's pull request -- the order's prompt here, the comment `wake.ts` leaves on the row --
 * goes through this and the two below, so no sentence can name one without saying which repository it is in.
 * @param number the pull request's number
 * @param repoKey the key of the repository it is in, or undefined for the home repository
 */
export function prMention(number: number, repoKey: string | undefined): string {
  return subjectMention({ repoKey, number });
}
