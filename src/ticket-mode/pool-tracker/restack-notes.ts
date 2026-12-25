/** The restack and the follow of a finished run's stack: the member below that merged is found, its open member is brought up to date, and what each pull request needs said (A11-248, HEY-89). */
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { conflictRoundLeft } from "../queue/queue-conflict-rounds.ts";
import type { ConflictAt, ConflictOn } from "../queue/queue-conflict-rounds.ts";
import { isEmptyMemberNote, isRestackedNote, isRestackNote, restackedAfter, restackStep } from "../stacked-pulls/stack-restack.ts";
import type { ConflictRound, RestackBelow, RestackDone } from "../stacked-pulls/stack-restack.types.ts";
import { isMergeable } from "../stacked-pulls/stack-rebase.ts";
import { applyRestackOutcome, settleWithoutRestack } from "../pool-base-merge/pool-restack-close.ts";
import { askUpdate } from "../pool-checks/pool-checks.ts";
import { restackMembers } from "../pool-base-merge/pool-restack-members.ts";
import { followBelow, isFollowNote } from "../pool-base-merge/pool-follow-below.ts";
import { factsOf } from "./stack-merge-notes.ts";
import type { StackMergeFacts } from "../../plugins/contracts/code-host.types.ts";
import { doesMergeBase, doesResumeOnConflict } from "../board-view/pull-status-and-notes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { MemberRestack } from "../pool-base-merge/pool-restack-close.types.ts";
import type { FoundMember, StackMember } from "../pool-base-merge/pool-found-stack.types.ts";
import type { FollowSweep } from "../pool-base-merge/pool-follow-below.types.ts";

/** What {@link sweepRestacks} decided for a run: the note of each pull request, the pull requests whose branch it moved, found conflicting or has closed (or is to close), and the feedback of the conflict round to start. */
type RestackSweep = Readonly<{ notes: Record<string, string>; moved: ReadonlySet<string>; feedback: readonly string[]; conflicts: ConflictOn }>;

type MutableSweep = { notes: Map<string, string>; moved: Set<string>; feedback: string[]; conflicts: Map<string, ConflictAt> };

/** The notes of one kind, as `isKind` tells it, that the run `entry` has now for the pull requests in `urls`, which it still holds open. */
const notesOf = (entry: Entry, urls: readonly string[], isKind: (note: string) => boolean): Record<string, string> =>
  Object.fromEntries(urls.flatMap((url) => (entry.retargets?.[url] !== undefined && isKind(entry.retargets[url]) ? [[url, entry.retargets[url]]] : [])));

/**
 * The notes that stay true whatever happens next: that a pull request was restacked. A note about a conflict or a refusal is only said while the sweep can see it. PURE.
 * @param notes the notes of the pull requests
 */
const restackedOnly = (notes: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(notes).filter(([, note]) => isRestackedNote(note)));

/**
 * The open member of a stack above one that merged is brought up to date with the default branch (A11-248, `stack-restack.ts`). It applies to a finished run stacked on a blocker's branch, or one whose pull request the board found on another run's branch with no record of it (HEY-44, `pool-found-stack.ts`), whose pull requests in the stack's repository are open. Recorded or found, only a run `mergesBase` passes is restacked: not one a person stopped, one that concluded or one whose ticket the tracker settled. It is done once for each
 * merged member below, and only when no workspace is open in the run and no merge of the blocker's branch is under way (the guards of {@link isMergeable} and `rebasing`). The member below is read live (`readPullState`), so a merge is seen on the first sweep after it, before
 * the conflict watch can read the conflict. The merge is the code host's `updateBranch`: no rebase and no force-push. Where the run resumes on a conflict and has rounds left, the conflicts of one sweep share one conflict round, whose feedback names the stack and the member that merged.
 * What a pull request needs said is its note. One the sweep cannot decide for keeps the restack note it had; one it will never decide for (a run it leaves alone, no stack, no pull request below it, a code host that cannot) keeps only the note that it was restacked.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param where the sweep's inputs
 * @param where.urls the run's open pull requests
 * @param where.bases the notes the base sweep decided
 * @param where.facts the sweep's merge-facts read
 * @param where.found the stack members found for the run
 * @param where.sayCannotRestack says once that the code host cannot restack
 */
export async function sweepRestacks(ctx: PoolContext, entry: Entry, { urls, bases, facts, found, sayCannotRestack }: { urls: readonly string[]; bases: Readonly<Record<string, string>>; facts: Map<string, StackMergeFacts | null>; found: readonly FoundMember[]; sayCannotRestack: () => void }): Promise<RestackSweep> {
  const kept = notesOf(entry, urls, isRestackNote);
  const members = restackMembers(ctx, entry, { bases, found });
  if (members.length === 0) return noRestacks(restackedOnly(kept));
  if (!canRestack(ctx)) {
    sayCannotRestack();
    return noRestacks(restackedOnly(kept));
  }
  if (!isMergeable(entry) || ctx.rebasing.has(entry.ticket.key)) return noRestacks(kept);
  return restackEach(ctx, entry, { members, kept, facts });
}

/** A sweep that decides nothing and keeps `notes`. */
function noRestacks(notes: Record<string, string>): RestackSweep {
  return { notes, moved: new Set(), feedback: [], conflicts: {} };
}

async function restackEach(ctx: PoolContext, entry: Entry, { members, kept, facts }: { members: readonly StackMember[]; kept: Record<string, string>; facts: Map<string, StackMergeFacts | null> }): Promise<RestackSweep> {
  const sweep: MutableSweep = { notes: new Map(Object.entries(kept)), moved: new Set<string>(), feedback: [], conflicts: new Map() };
  for (const member of members) {
    const decided = await restackMember(ctx, entry, { member, facts });
    if (decided !== null) applyRestack(sweep, member.url, decided);
  }
  return { notes: Object.fromEntries(sweep.notes), moved: sweep.moved, feedback: sweep.feedback, conflicts: Object.fromEntries(sweep.conflicts) };
}

function applyRestack(sweep: MutableSweep, url: string, decided: MemberRestack): void {
  if (decided.note === null) sweep.notes.delete(url);
  else sweep.notes.set(url, decided.note);
  if (decided.moved) sweep.moved.add(url);
  if (decided.feedback !== null) sweep.feedback.push(decided.feedback);
  if (decided.conflict !== undefined) sweep.conflicts.set(url, decided.conflict);
}

/**
 * The follow (HEY-89, {@link followBelow}) of the stack `members` found for the finished run `entry`, whose open pull requests are `urls`, under the guards the restack keeps, with `skip` left out and `facts` shared with the sweep. A run that `ctx` does not write to on this pass keeps the follow notes it had.
 * @param ctx the pool's context
 * @param entry the finished run
 * @param where the sweep's inputs
 * @param where.urls the run's open pull requests
 * @param where.members the stack members found for the run
 * @param where.skip the pull requests the sweeps before decided
 * @param where.facts the sweep's merge-facts read
 */
export async function sweepFollows(ctx: PoolContext, entry: Entry, { urls, members, skip, facts }: { urls: readonly string[]; members: readonly FoundMember[]; skip: ReadonlySet<string>; facts: Map<string, StackMergeFacts | null> }): Promise<FollowSweep> {
  const held = members.length > 0 && (!canRestack(ctx) || !isMergeable(entry) || ctx.rebasing.has(entry.ticket.key));
  if (held) return { notes: notesOf(entry, urls, isFollowNote), moved: new Set(), feedback: [], conflicts: {} };
  return followBelow(ctx, entry, { members, skip, factsOf: (url) => factsOf(ctx, url, facts), roundOf: (on) => conflictRoundOf(entry, on), mayWrite: () => writableNow(ctx, entry.ticket.key) });
}

/**
 * Whether the run `key` may still be pushed to, as the queue of `ctx` holds it now: reads were awaited since the sweep looked, and a person may have taken the run up, or the tracker settled its ticket ({@link mergesBase}).
 * @param ctx the pool's context
 * @param key the run's ticket key
 */
const writableNow = (ctx: PoolContext, key: string): boolean => ctx.store.get().entries.some((each) => each.ticket.key === key && isMergeable(each) && doesMergeBase(each)) && !ctx.rebasing.has(key);

/**
 * Whether the code host can update a branch and read a stack, which the restack needs. PURE: the sweep's `sayCannotRestack` says once that a host cannot.
 * @param ctx the pool's context
 */
function canRestack(ctx: PoolContext): boolean {
  return ctx.codeHost.updateBranch !== undefined && ctx.codeHost.stackMergeFactsOf !== undefined;
}

/**
 * One open member of a stack: merge the default branch into it when the member below has merged and it has not been done, and say what happened. The base this conflict would be against is the default branch as it is once the member below has merged: the same merged pull request again is the same base (A11-374). Null: nothing is decided for it, so its note stands.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param where the member and the sweep's merge-facts read
 * @param where.member the open member of the stack
 * @param where.facts the sweep's merge-facts read
 */
async function restackMember(ctx: PoolContext, entry: Entry, { member, facts }: { member: StackMember; facts: Map<string, StackMergeFacts | null> }): Promise<MemberRestack | null> {
  const open = await openedMember(ctx, entry, { member, facts });
  if (open === null) return null;
  const { url, key, previous, done, below, read } = open;
  const at: ConflictAt = { base: `merged ${below.url}` };
  const step = restackStep({ facts: read, below, done, previousNote: previous });
  if (!step.restack) return settleWithoutRestack(ctx, entry, { url, below, done, read, previousNote: previous, note: step.note, mayWrite: () => writableNow(ctx, key) });
  if (!writableNow(ctx, key)) return null;
  const result = await askUpdate(ctx, url, read.head);
  return applyRestackOutcome(ctx, { key, url, read, below, round: conflictRoundOf(entry, { [url]: at }), at, result });
}

/**
 * A member's restack reading: the member below it that merged, its merge facts, the restack's record and its last note. Null when either read is missing, so nothing is decided for the member.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param need the open member and the sweep's merge-facts read
 * @param need.member the open member of the stack
 * @param need.facts the sweep's merge-facts read
 * @returns the reading, or null when either read is missing
 */
async function openedMember(ctx: PoolContext, entry: Entry, need: { member: StackMember; facts: Map<string, StackMergeFacts | null> }): Promise<{ url: string; key: string; previous: string | undefined; done: RestackDone | undefined; below: RestackBelow; read: StackMergeFacts } | null> {
  const { url, candidates } = need.member;
  const previous = entry.retargets?.[url];
  const done = ctx.restacked.get(url) ?? doneFromNote(previous, url);
  const below = await belowOf(ctx, { key: need.member.key, candidates, done });
  const read = below === null ? null : await factsOf(ctx, url, need.facts);
  if (below === null || read === null) return null;
  return { url, key: entry.ticket.key, previous, done, below, read };
}

/**
 * What a conflict found by the restack earns the run: a conflict round where it resumes on one and the cap does not stop it (a conflict at the base the last conflict round was started at counts toward the cap, A11-374), the cap otherwise, and none where the board does not resume it. PURE.
 * @param entry the run
 * @param on the conflicts found, by pull request
 */
function conflictRoundOf(entry: Entry, on: ConflictOn): ConflictRound {
  if (doesResumeOnConflict(entry)) return conflictRoundLeft(entry, on) ? "round" : "capped";
  return "none";
}

/**
 * The restack a pull request's note says was made: the note stands in for the memory a restart lost. A note about a conflict or a refusal does not, so the restack is made again and finds the conflict, or finds it resolved.
 * @param note the pull request's note, when it has one
 * @param url the pull request's address
 */
function doneFromNote(note: string | undefined, url: string): { merged: string } | undefined {
  const merged = note === undefined || !(isRestackedNote(note) || isEmptyMemberNote(note)) ? null : restackedAfter(note, url);
  return merged === null ? undefined : { merged };
}

/**
 * The member below that merged: the one the restack was made after, or else the first of the blocker's pull requests in the repository that the code host says is merged now, or null when none is.
 * @param ctx the pool's context
 * @param where the member below's inputs
 * @param where.key the blocker's ticket key
 * @param where.candidates the blocker's pull requests in the repository
 * @param where.done the restack already made
 */
async function belowOf(ctx: PoolContext, { key, candidates, done }: { key: string; candidates: readonly string[]; done: Readonly<{ merged: string }> | undefined }): Promise<RestackBelow | null> {
  const merged = done !== undefined && candidates.includes(done.merged) ? done.merged : await firstMerged(ctx, candidates);
  return merged === undefined ? null : { key, url: merged, state: "MERGED" };
}

/**
 * The first of `urls` the code host says is merged, read in turn and no further than that one.
 * @param ctx the pool's context
 * @param urls the pull requests to read
 */
async function firstMerged(ctx: PoolContext, urls: readonly string[]): Promise<string | undefined> {
  for (const url of urls) if ((await ctx.codeHost.readPullState(url)) === "MERGED") return url;
  return undefined;
}
