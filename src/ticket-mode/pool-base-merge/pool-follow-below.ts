// @ts-check
/**
 * A member of a stack the board holds no record of follows the branch of the open member below it (HEY-89), and what the card and a conflict round say about it.
 *
 * A stack the board recorded follows a moved branch through `rebaseStacked` (`pool-tracker.ts`), which needs a `stackBase`. A stack made by hand has none (HEY-44 reads it and records none), so the code host's `updateBranch` merges the pull request's base,
 * which is the branch below, into it: no rebase and no force-push. It is asked once for each head below, whoever moved it. Once the member below has merged, the restack (A11-248) is what brings the member up to date, and nothing is done here.
 *
 * It runs from `retargetStacked`, which applies the guards every board write to a run's branch keeps and stays the one writer of a finished run's per-URL notes: this returns the notes and the caller records them.
 */
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { StackMergeFacts } from "../../plugins/contracts/code-host.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { askUpdate } from "../pool-checks/pool-checks.ts";
import type { FoundMember } from "./pool-found-stack.ts";
import { followHead } from "./pool-restack-close.ts";
import { log } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ConflictAt, ConflictOn } from "../queue/queue-conflict-rounds.ts";
import { numberOf } from "../stacked-pulls/stack-restack.ts";
import type { ConflictRound } from "../stacked-pulls/stack-restack.types.ts";
import { conflictLine } from "../worker-files/worker-files.ts";

/** The feedback is read for its state and its head, which no account's own words change, so it names no account as the board's own. */
const NO_ACCOUNT = "";

/** A note about a conflict or a refusal, the only two the follow writes. */
const FOLLOW_NOTE = /^#\d+ (conflicts with #\d+'s branch after it moved|could not be brought up to date with #\d+'s branch: )/;

/** Whether `note`, a per-pull-request note, is one the follow wrote, so the sweep of the bases neither keeps nor clears it. PURE. */
export const isFollowNote = (note: string): boolean => FOLLOW_NOTE.test(note);

/** What the follow decided for a run: the note of each pull request, those whose branch it moved or found conflicting, and the feedback of the conflict round to start. */
export type FollowSweep = Readonly<{ notes: Record<string, string>; moved: ReadonlySet<string>; feedback: readonly string[]; conflicts: ConflictOn }>;

/** What the follow decided for one pull request: its note (null clears it), whether its branch moved or conflicts, and the feedback of the conflict round it earns. */
type Followed = Readonly<{ note: string | null; moved: boolean; feedback: string | null; conflict?: ConflictAt }>;

const NOTHING: Followed = { note: null, moved: false, feedback: null };

export type FollowInput = Readonly<{
  /** The stacks the sweep found with no record. */
  members: readonly FoundMember[];
  /** The pull requests whose base or restack this pass has already decided. */
  skip: ReadonlySet<string>;
  factsOf: (url: string) => Promise<StackMergeFacts | null>;
  /** The restack's rule for what a conflict earns the run. */
  roundOf: (on: ConflictOn) => ConflictRound;
  /** Whether the run may still be pushed to, asked after the last read. */
  mayWrite: () => boolean;
}>;

/** The member below as it is now: the address of its open pull request and that one's head. */
type Below = Readonly<{ url: string; head: string }>;

/** The head below a pull request and the pull request's own head when the code host was last asked to update it. */
type Asked = Readonly<{ below: string; own: string }>;

/** Each {@link Asked} of a pool, by the pull request's address. */
const ASKED = new WeakMap<PoolContext, Map<string, Asked>>();

/**
 * Brings each of `members` up to date with the branch of the open member below it, once for each head of that branch, for the finished run `entry` of the pool `ctx`. The pull requests in `skip` are left out.
 * `factsOf` reads a pull request's stack, `roundOf` says what a conflict earns the run, and `mayWrite` whether it may still be pushed to. A pull request nothing can be decided for on this pass keeps the note it had.
 */
export async function followBelow(ctx: PoolContext, entry: Entry, { members, skip, factsOf, roundOf, mayWrite }: FollowInput): Promise<FollowSweep> {
  const followed: (readonly [string, Followed])[] = [];
  for (const member of members.filter(({ url }) => !skip.has(url))) {
    followed.push([member.url, await followMember(ctx, entry, { member, factsOf, roundOf, mayWrite })]);
  }
  return sweepOf(followed);
}

type MemberInput = Pick<FollowInput, "factsOf" | "roundOf" | "mayWrite"> & Readonly<{ member: FoundMember }>;

/**
 * One `member` of the run `entry`: nothing new is decided when the member, or the member below it, cannot be read, or `ctx` already asked at these heads. Both are read through the code host's shared read, so a sweep with nothing moved costs no read of its own;
 * `factsOf`, which does, is read only once there is something to ask. `roundOf` is the restack's rule for a conflict and `mayWrite` the guard on the push.
 */
async function followMember(ctx: PoolContext, entry: Entry, { member, factsOf, roundOf, mayWrite }: MemberInput): Promise<Followed> {
  const { url, branch } = member;
  const own = await ctx.codeHost.readPullFeedback(url, NO_ACCOUNT);
  if (own !== null && !isOpenOn(own, branch)) return NOTHING;
  const below = own === null ? null : await openBelow(ctx, member.candidates);
  if (below === "none") return NOTHING;
  if (own === null || below === null) return keptAsItWas(entry, url);
  const asked = askedIn(ctx).get(url);
  if (asked?.below === below.head) return asked.own === own.head ? keptAsItWas(entry, url) : NOTHING;
  return askUnlessSettled(ctx, entry, { member, below, factsOf, roundOf, mayWrite });
}

/** Whether the pull request read as `own` is open and still merges into `branch`. PURE. */
const isOpenOn = (own: Pick<PullFeedback, "state" | "base">, branch: string): boolean => own.state === "open" && own.base === branch;

/** Asks for `member` of the run `entry` to be brought up to date with `below`, unless `factsOf` says it is queued to merge, merged or moved off the branch, or `mayWrite` says the run has been taken up since the sweep looked: `ctx` and `roundOf` as for {@link askToFollow}. */
async function askUnlessSettled(ctx: PoolContext, entry: Entry, { member, below, factsOf, roundOf, mayWrite }: MemberInput & Readonly<{ below: Below }>): Promise<Followed> {
  const facts = await factsOf(member.url);
  if (facts === null || !mayWrite()) return keptAsItWas(entry, member.url);
  if (facts.base !== member.branch || facts.settled !== null) return NOTHING;
  return askToFollow(ctx, entry, { member, below, own: facts.head, roundOf });
}

/** The follow's note the run `entry` has for the pull request at `url`, kept, with nothing moved. PURE. */
function keptAsItWas(entry: Entry, url: string): Followed {
  const note = entry.retargets?.[url];
  return note !== undefined && isFollowNote(note) ? { ...NOTHING, note } : NOTHING;
}

/** The first of `urls` the code host of `ctx` reads as open, "none" when it read every one and none is, or null when it could not read one and saw none open. */
async function openBelow(ctx: PoolContext, urls: readonly string[]): Promise<Below | "none" | null> {
  let unread = false;
  for (const url of urls) {
    const read = await ctx.codeHost.readPullFeedback(url, NO_ACCOUNT);
    if (read === null) unread = true;
    else if (read.state === "open" && read.head !== null) return { url, head: read.head };
  }
  return unread ? null : "none";
}

/** What `ctx` was last asked, by pull request. */
function askedIn(ctx: PoolContext): Map<string, Asked> {
  const kept = ASKED.get(ctx) ?? new Map<string, Asked>();
  ASKED.set(ctx, kept);
  return kept;
}

type Ask = Readonly<{ member: FoundMember; below: Below; own: string; roundOf: FollowInput["roundOf"] }>;

/** Asks the code host of `ctx` to update the branch of `member`, whose head is `own`, and says what came of it for the run `entry`. A refusal is not remembered against the head of `below`, so the next sweep asks again. `roundOf` is the restack's rule for a conflict. */
async function askToFollow(ctx: PoolContext, entry: Entry, { member, below, own, roundOf }: Ask): Promise<Followed> {
  const result = await askUpdate(ctx, member.url, own);
  if (result.kind === "refused") return sayNew(entry, member.url, refusedNote(member.url, below.url, result.reason));
  askedIn(ctx).set(member.url, { below: below.head, own });
  if (result.kind === "conflict") return conflicted(entry, { member, below, roundOf });
  return result.kind === "updated" ? broughtUpToDate(ctx, entry, { member, below, own }) : NOTHING;
}

/** Logs that the branch of `member` took the head of `below`, and moves the head the run `entry` of `ctx` ended at from `own`, as the restack does, so the push is not read as a person's. */
async function broughtUpToDate(ctx: PoolContext, entry: Entry, { member, below, own }: Omit<Ask, "roundOf">): Promise<Followed> {
  const { url, branch } = member;
  const key = entry.ticket.key;
  log(`${key}: #${numberOf(url)} brought up to date with #${numberOf(below.url)}'s branch ${branch} at ${shortSha(below.head)}`);
  await followHead(ctx, key, { url, from: own });
  return { ...NOTHING, moved: true };
}

const shortSha = (sha: string): string => sha.slice(0, 7);

/** The problem `note` for the pull request at `url`, logged when the card of the run `entry` does not say it yet. */
function sayNew(entry: Entry, url: string, note: string): Followed {
  if (note !== entry.retargets?.[url]) log(`${entry.ticket.key}: ${note}`);
  return { ...NOTHING, note };
}

/** A conflict of `member` with the branch of `below`: its note, and, where `roundOf` has a round for the run `entry`, the feedback that names the stack. */
function conflicted(entry: Entry, { member, below, roundOf }: Omit<Ask, "own">): Followed {
  const { url, branch, key: belowKey } = member;
  const at: ConflictAt = { base: below.head };
  const round = roundOf({ [url]: at });
  const said = { ...sayNew(entry, url, conflictNote(url, below.url, round)), moved: true };
  if (round !== "round") return said;
  const feedback = [
    conflictLine(url, branch),
    `${entry.ticket.key} is stacked on ${belowKey}; the branch of its pull request #${numberOf(below.url)} (${below.url}) moved to ${shortSha(below.head)}, and merging it into ${url} conflicted.`,
  ].join("\n");
  return { ...said, feedback, conflict: at };
}

/** The note for the pull request at `url` that the code host refused (`reason`) to bring up to date with the branch of the one at `belowUrl`. PURE. */
const refusedNote = (url: string, belowUrl: string, reason: string): string => `#${numberOf(url)} could not be brought up to date with #${numberOf(belowUrl)}'s branch: ${reason}; atomaut tries again`;

/** The note for the pull request at `url` that conflicts with the branch of the one at `belowUrl`, by what `round` says the conflict earns. PURE. */
function conflictNote(url: string, belowUrl: string, round: ConflictRound): string {
  const lead = `#${numberOf(url)} conflicts with #${numberOf(belowUrl)}'s branch after it moved`;
  if (round === "round") return `${lead}: a conflict round resolves it`;
  return round === "capped" ? `${lead}, and the conflict rounds are used up: Respond to review starts another` : `${lead}, and no conflict round starts on this run`;
}

/** The decisions of each pull request in `followed`, by address, as one {@link FollowSweep}. PURE. */
function sweepOf(followed: readonly (readonly [string, Followed])[]): FollowSweep {
  return {
    notes: Object.fromEntries(followed.flatMap(([url, { note }]) => (note === null ? [] : [[url, note]]))),
    moved: new Set(followed.filter(([, { moved }]) => moved).map(([url]) => url)),
    feedback: followed.flatMap(([, { feedback }]) => (feedback === null ? [] : [feedback])),
    conflicts: Object.fromEntries(followed.flatMap(([url, { conflict }]) => (conflict === undefined ? [] : [[url, conflict]]))),
  };
}
