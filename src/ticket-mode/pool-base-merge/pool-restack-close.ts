// @ts-check
import { stackBlockersOf } from "../board-view/waits-on.ts";
import type { StackMergeFacts, UpdateBranchResult } from "../../plugins/contracts/code-host.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { settledByPulls } from "../board-view/pull-settled.ts";
import { askUpdate } from "../pool-checks/pool-checks.ts";
import { isBaseOfAnother } from "./pool-found-stack.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { moveOutcomeHeads } from "../queue/queue-pull-heads.ts";
import type { ConflictAt } from "../queue/queue-conflict-rounds.ts";
import { SETTLED, type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { closeComment, closeNote, isEmptyMember, hasOwnFile, isEmptyMemberNote, isClosedMemberNote, isRestackedNote, isLikelyEmpty, restackFeedback, restackNote } from "../stacked-pulls/stack-restack.ts";
import type { CloseOutcome, ConflictRound, EmptyMemberInput, RestackBelow, RestackDone, RestackOutcome } from "../stacked-pulls/stack-restack.types.ts";
import { attemptAsync } from "../../lib/attempt.ts";

/** The feedback is read for its files and its head, which no account's own words change, so it names no account as the board's own. */
const NO_ACCOUNT = "";

export type CloseInput = Readonly<{ url: string; below: RestackBelow; done: RestackDone; read: Pick<StackMergeFacts, "base" | "defaultBranch" | "head" | "settled">; previousNote: string | undefined; mayWrite: () => boolean }>;

/**
 * What the sweep decides for a member the restack does not touch: its note stands, or a close of the empty member replaces it.
 * A member that is closed is not handed to the arm bot, on this sweep or the ones before the board lists it closed. One that is empty and could not be closed still is, as it was before.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param need what the member's close needs
 * @param need.url the member's pull request
 * @param need.below the member below it, merged
 * @param need.done the restack's record, if any
 * @param need.read the member's merge facts
 * @param need.previousNote the member's last note
 * @param need.note the step's note, which stands when no close replaces it
 * @param need.mayWrite whether the run may still be written to
 * @returns what the restack decided for the member
 */
export async function settleWithoutRestack(ctx: PoolContext, entry: Entry, need: { url: string; below: RestackBelow; done: RestackDone | undefined; read: StackMergeFacts; previousNote: string | undefined; note: string | null; mayWrite: () => boolean; }): Promise<MemberRestack> {
  const { url, below, done, read, previousNote, note: stepNote, mayWrite } = need;
  const closing = done === undefined ? null : await closeEmptyMember(ctx, entry, { url, below, done, read, previousNote, mayWrite });
  const note = closing ?? stepNote;
  return { note, moved: note !== null && isClosedMemberNote(note), feedback: null };
}

/**
 * What the board says of an open member it brought up to date on an earlier sweep, once it has read the member's files: that it was closed, that closing it failed (and is tried again), or that this code host cannot close it. A member with a file of its own is
 * remembered by head, so it is not read again at that head, and a member the board had said was empty that now holds a file of its own is back to "restacked". Null: nothing is decided, so its note stands. A member whose restack conflicted or was refused is never
 * looked at, nor one that is queued to merge, merged, or not based on the default branch, nor one another run is stacked on, by record or by the branch its open pull request merges into (HEY-44: closing it would leave that run's base dead). It is closed when a second read, on a later sweep, finds it empty at the same head. Its branch is updated, or it is closed, only where `mayWrite` still says so once the reads are over. NEVER THROWS: a close the code host refuses is a note.
 * It runs on a sweep after the one that restacked the member, so its read of the files is never the one made in the same pass as the merge. It returns the note and the caller records it, so `retargetStacked` stays the one writer of a finished run's notes.
 * Its two reads must be two reads: the code host shares one among a sweep's readers, and a sweep can follow the last one by less than that.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param input what the member's close needs
 * @param input.url the member's pull request
 * @param input.below the member below it, merged
 * @param input.done the restack's record
 * @param input.previousNote the member's last note
 * @param input.read the member's merge facts
 * @param input.mayWrite whether the run may still be written to
 */
export async function closeEmptyMember(ctx: PoolContext, entry: Entry, { url, below, done, previousNote, read, mayWrite }: CloseInput): Promise<string | null> {
  const { codeHost } = ctx;
  if (!closeCandidate(previousNote, read, done)) return null;
  codeHost.refreshPull?.(url);
  const feedback = await codeHost.readPullFeedback(url, NO_ACCOUNT);
  if (feedback === null || feedback.state !== "open") return null;
  if (hasOwnFile(feedback.files)) return ownChangesNote(ctx, { url, below, done, read, previousNote, head: feedback.head });
  if (!feedback.filesComplete || feedback.head === null || await hasMembersAbove(ctx, entry, url)) return null;
  if (!mayWrite()) return null;
  if (restackHeadUnknown(done)) return confirmRestack(ctx, entry, { url, done, head: feedback.head });
  return emptyCloseNote(ctx, entry, { url, below, done, previousNote, observed: { files: feedback.files, filesComplete: feedback.filesComplete, head: feedback.head, done } });
}

/**
 * The note of a member that holds a file of its own: it is back to "restacked" when the board had said it was empty.
 * @param ctx the pool's context
 * @param member the member's pull request, its restack's record, and its last note
 * @param member.url the member's pull request
 * @param member.below the member below it, merged
 * @param member.done the restack's record
 * @param member.read the member's merge facts
 * @param member.previousNote the member's last note
 * @param member.head the head the read was made at, or null when the code host did not say
 */
function ownChangesNote(ctx: PoolContext, member: Readonly<{ url: string; below: RestackBelow; done: RestackDone; read: CloseInput["read"]; previousNote: string | undefined; head: string | null }>): string | null {
  remember(ctx, { url: member.url, done: member.done, head: member.head, what: "ownChangesAt" });
  return wasSaidEmpty(member.previousNote) ? restackNote({ url: member.url, defaultBranch: member.read.defaultBranch, below: member.below, outcome: { kind: "updated" } }) : null;
}

/**
 * The note of a member the read found empty: closed when a second read finds it empty at the same head, else remembered as empty.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param member the member's pull request, its restack's record, its last note, and what the read found
 * @param member.url the member's pull request
 * @param member.below the member below it, merged
 * @param member.done the restack's record
 * @param member.previousNote the member's last note
 * @param member.observed what the read of the member's files found
 */
async function emptyCloseNote(ctx: PoolContext, entry: Entry, member: Readonly<{ url: string; below: RestackBelow; done: RestackDone; previousNote: string | undefined; observed: EmptyMemberInput }>): Promise<string | null> {
  const { url, below, done, previousNote, observed } = member;
  if (!isLikelyEmpty(observed)) return null;
  if (!isEmptyMember(observed)) {
    remember(ctx, { url, done, head: observed.head, what: "emptyAt" });
    return null;
  }
  const note = closeNote({ url, below, outcome: await closeOutcome(ctx, url, below) });
  if (note !== previousNote) log(`${entry.ticket.key}: ${note}`);
  return note;
}

/**
 * Whether the member is a candidate for closing: its last note says it was restacked or found empty, it is open on the default branch, and no change of its own has landed since the restack.
 * @param previousNote the member's last note
 * @param read the member's stack merge facts
 * @param done the restack's record
 * @returns whether it is a candidate
 */
function closeCandidate(previousNote: string | undefined, read: CloseInput["read"], done: RestackDone): boolean {
  if (!isCandidate(previousNote)) return false;
  if (!isOpenOnDefaultBranch(read)) return false;
  return done.ownChangesAt !== read.head;
}

/**
 * Whether the head the restack was made at is not known (a restart lost it, and the note that says the member was restacked does not keep it), so no head read can be told from one that came before the restack.
 * @param done the restack's record
 */
const restackHeadUnknown = (done: RestackDone): boolean => done.head === undefined && done.upToDate !== true;

/**
 * Asks the code host once whether the member's branch already has the default branch, which settles what a read of the head cannot: the answer is the host's own merge state, not a file list that may lag. Branch current (`up-to-date`): the head is
 * past the restack, and a later sweep reads the member's files. Merged in just now (`updated`): that is the restack, made at this head, and a later head is the one to read. Anything else (a conflict, a refusal) leaves the member as it was, for the watch and the next
 * sweep. Null: the note stands.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param input what the check needs
 * @param input.url the member's pull request
 * @param input.done the restack's record
 * @param input.head the head the member was read at
 */
async function confirmRestack(ctx: PoolContext, entry: Entry, { url, done, head }: { url: string; done: RestackDone; head: string }): Promise<null> {
  const result = await askUpdate(ctx, url, head);
  if (result.kind === "up-to-date") ctx.restacked.set(url, { ...done, head, upToDate: true });
  if (result.kind === "updated") {
    ctx.restacked.set(url, { ...done, head });
    await followHead(ctx, entry.ticket.key, { url, from: head });
  }
  return null;
}

/**
 * A merge pushed to a finished run's pull request moves its head: the head the run ended at moves with it, so the push is not read as a person's (A11-153). The host answers before it has merged, so the head read here can still be `from`: the merge is
 * recorded as the board's own (A11-286), and the watch moves the head once it has moved.
 * @param ctx the pool's context
 * @param key the run's key
 * @param given the member's pull request and the head the run ended at
 * @param given.url the member's pull request
 * @param given.from the head the run ended at
 */
export async function followHead(ctx: PoolContext, key: string, given: { url: string; from: string }): Promise<void> {
  const { url, from } = given;
  ctx.baseMerges.set(url, { head: from, step: "behind", at: ctx.now() });
  const to = (await ctx.codeHost.stackMergeFactsOf?.(url))?.head;
  if (to !== undefined && to !== from) update(ctx, (queue) => moveOutcomeHeads(queue, key, { from, to }));
}

/**
 * Whether another run that is not settled is stacked on this run's branch: closing its pull request at `url` would strand that run on a base that never merges.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param url the member's pull request
 */
const hasMembersAbove = async (ctx: PoolContext, entry: Entry, url: string): Promise<boolean> =>
  ctx.store.get().entries.some((other) => other.ticket.key !== entry.ticket.key && stackBlockersOf(other).some((blocker) => blocker.key === entry.ticket.key && blocker.branch) && settledByPulls(other) === null)
    || isBaseOfAnother(ctx, entry, url);

/**
 * Whether the member is neither queued to merge nor merged, and is based on the default branch, which is where a restacked member is.
 * @param read the member's stack merge facts
 * @param read.settled the member's settled state, null while it is open
 * @param read.base the branch the member's pull request merges into
 * @param read.defaultBranch the repository's default branch
 */
const isOpenOnDefaultBranch = ({ settled, base, defaultBranch }: Pick<StackMergeFacts, "base" | "defaultBranch" | "settled">): boolean => settled === null && base === defaultBranch;

/**
 * Remembers the head at which a read found a file of the member's own (`ownChangesAt`, so it is not read again at it) or none (`emptyAt`, which a second read must find again before the member is closed). A head the code host does not say is not remembered.
 * @param ctx the pool's context
 * @param remembered what is remembered, and where
 * @param remembered.url the member's pull request
 * @param remembered.done the restack's record
 * @param remembered.head the head the read was made at, or null when the code host did not say
 * @param remembered.what which of the two is remembered
 */
function remember(ctx: PoolContext, remembered: Readonly<{ url: string; done: RestackDone; head: string | null; what: "ownChangesAt" | "emptyAt" }>): void {
  const { url, done, head, what } = remembered;
  if (head !== null) ctx.restacked.set(url, { ...done, [what]: head });
}

/**
 * Whether the member's note says it holds nothing of its own and is not closed yet.
 * @param note the member's last note
 */
const wasSaidEmpty = (note: string | undefined): boolean => note !== undefined && isEmptyMemberNote(note);

/**
 * Whether the note a member has is one the board has reason to look at its files for: it was restacked, or it is empty and not closed yet.
 * @param note the member's last note
 */
const isCandidate = (note: string | undefined): boolean => note !== undefined && (isRestackedNote(note) || isEmptyMemberNote(note));

/**
 * Closes the member with the board's comment, if the code host can, and says what came of it. It uses the code host's optional `closePull`, as the workers' account (contract 1.23), and a host without it gets a note that the member is to be closed.
 * @param ctx the pool's context
 * @param url the member's pull request
 * @param below the member below it, merged
 */
async function closeOutcome(ctx: PoolContext, url: string, below: RestackBelow): Promise<CloseOutcome> {
  const { closePull } = ctx.codeHost;
  if (closePull === undefined) return { kind: "unsupported" };
  const closed = await attemptAsync(() => closePull.call(ctx.codeHost, url, closeComment(url, below)));
  return closed.ok ? { kind: "closed" } : { kind: "refused", reason: messageOf(closed.error) };
}

/** What the restack decided for one pull request: its note (null clears it), whether its branch moved or conflicts or the member is empty, and the feedback of the conflict round it earns. */
export type MemberRestack = Readonly<{ note: string | null; moved: boolean; feedback: string | null; conflict?: ConflictAt }>;

/**
 * Whether the run no longer needs its base kept: its pull requests all merged or closed ({@link settledByPulls}), or its tracker state is one of the settled ones.
 * @param entry the run's entry
 * @returns whether it is settled
 */
export function settledRun(entry: Entry): boolean {
  return settledByPulls(entry) !== null || SETTLED.has(entry.trackerState ?? "");
}

/**
 * What the sweep decides for a member the restack touched, after the code host answered: the note is kept, the restack's record is kept unless the host refused, the head is
 * followed when the branch was updated, and the conflict round's feedback is earned when the restack conflicted where the board rounds on conflicts. The conflict is against the default
 * branch as it is once the member below has merged: the same merged pull request again is the same base (A11-374).
 * @param ctx the pool's context
 * @param need what the outcome needs
 * @param need.key the run's key
 * @param need.url the member's pull request
 * @param need.read the member's merge facts
 * @param need.below the member below it, merged
 * @param need.round the conflict round the restack earns
 * @param need.at the conflict's base
 * @param need.result the code host's answer
 * @returns what the restack decided for the member
 */
export async function applyRestackOutcome(ctx: PoolContext, need: { key: string; url: string; read: StackMergeFacts; below: RestackBelow; round: ConflictRound; at: ConflictAt; result: UpdateBranchResult; }): Promise<MemberRestack> {
  const { key, url, read, below, round, at, result } = need;
  const outcome: RestackOutcome = result.kind === "conflict" ? { kind: "conflict", round } : result;
  const note = restackNote({ url, defaultBranch: read.defaultBranch, below, outcome });
  if (result.kind !== "refused") ctx.restacked.set(url, { merged: below.url, head: read.head, ...(result.kind === "up-to-date" ? { upToDate: true as const } : {}) });
  if (result.kind === "updated") await followHead(ctx, key, { url, from: read.head });
  log(`${key}: ${note}`);
  const feedback = result.kind === "conflict" && round === "round" ? restackFeedback({ url, defaultBranch: read.defaultBranch, below, key }) : null;
  return { note, moved: result.kind === "updated" || result.kind === "conflict", feedback, ...(feedback === null ? {} : { conflict: at }) };
}
