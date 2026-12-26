// @ts-check
/** The board never merges: it only asks the arm bot to arm a pull request. */
import { log, messageOf } from "../pool/pool-state.ts";
import { askRefusal } from "../merge-holds/person.ts";
import type { EqualPatchRead, PatchHead } from "./pool-equal-patch.types.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { isReviewerAuthor, reviewerLogin, isReviewPostedAt } from "../reviewer-port/reviewer-port.ts";
import { STACK_MERGE_ASK_AGAIN_MS, stackMergeRequestOf } from "../stacked-pulls/stack-merge.ts";
import type { EqualPatchApproval } from "../../plugins/contracts/equal-patch.types.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { isHeldForReviewOnly } from "./pool-approval-coverage.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Asked, CarryRequest, StaleCarry, CarryAsk, ArmedCarry, ArmRecord, UrlHeadKey } from "./pool-equal-patch.types.ts";
import type { Carried } from "../reviewer-port/reviewer-memory-file.types.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";


/** How long a head whose patch read could not answer (an empty diff, a compare that failed) waits before it is read again: the reads are a few calls, and the early pass looks every minute. */
const UNREAD_ASK_AGAIN_MS = 5 * 60_000;

const ASKED = new WeakMap<PoolContext, Asked>();

const askedOf = (context: PoolContext): Asked => {
  const held = ASKED.get(context) ?? { none: new Set<string>(), unreadAt: new Map<string, number>(), refusedAt: new Map<string, number>() };
  ASKED.set(context, held);
  return held;
};

/**
 * Whether the head is worth asking about: no review of the reviewer's is posted at it, and its approval sits at another commit. The read costs nothing on the common path: a head with no earlier approval, or one already reviewed,
 * asks the code host nothing.
 * @param state the head's review state
 */
const canCarry = (state: ReviewState): boolean =>
  !isReviewPostedAt(state.reviews, state.head) && state.reviews.some((review) => isReviewerAuthor(review.author) && review.state === "APPROVED" && review.commit !== state.head);

/**
 * Whether the head of `state` carries the reviewer's approval from an earlier commit with an equal patch, recording the carry when the code host says one stands and asking the arm bot once for it. A head
 * whose checks have not settled is not asked about before a reviewer was started for it, as no reviewer would start for it either.
 * A stacked pull request rebased onto main after the one below it merged has a new head with the same patch, and the verdict door refuses a second review at an equal patch, so a reviewer started for it posts nothing and no review event arms it: the pull request would sit approved until a person dispatched it. The board decides, not the reviewer, so it asks the code host before it starts one.
 * An ended reviewer's verdict owed for the head is over once the approval carries, so nothing is re-posted, prompted or said as not posted.
 * @param context the pool's context
 * @param url the pull request
 * @param given the head's review state and the writer of the reviewer memory
 * @param given.state the head's review state
 * @param given.remember writes the reviewer memory
 */
export async function carryEqualPatchApproval(context: PoolContext, url: string, given: CarryRequest): Promise<boolean> {
  const { state, remember } = given;
  const { head } = state;
  const key = `${url}@${head}`;
  const { carried } = context.reviewerMemory;
  const held = carried.get(key);
  if (held !== undefined && !isStillStanding(state)) return dropStaleCarry({ carried, url, key, held, state, remember });
  const carry = held ?? (await approvalToCarry(context, { url, state, remember }));
  if (carry === null) return false;
  if (await armCarriedHead(context, { url, head, carried: carry })) remember();
  return true;
}

function dropStaleCarry({ carried, url, key, held, state, remember }: StaleCarry): boolean {
  carried.delete(key);
  remember();
  log(`${url}: the approval at ${held.from.slice(0, 8)} carried to ${state.head.slice(0, 8)} no longer stands, so the head is reviewed`);
  return false;
}

async function approvalToCarry(context: PoolContext, { url, state, remember }: CarryAsk): Promise<Carried | null> {
  const { head } = state;
  const key = `${url}@${head}`;
  const { carried, reposts } = context.reviewerMemory;
  if (await isCarryBarred(context, url, state)) return null;
  const standing = await standingApproval(context, { url, head, key });
  if (standing === null) return null;
  carried.set(key, standing);
  reposts.delete(key);
  remember();
  return standing;
}

/**
 * Whether no approval may carry to the head of `state`, the pull request at `url` in the pool `ctx`: one unsettled with no reviewer started is not asked about, unless the board's review hold is all that keeps it so (HEY-391), where a reviewer's verdict would be refused.
 * @param context The pool context.
 */
async function isCarryBarred(context: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  if (!canCarry(state)) return true;
  return !state.settled && !context.reviewerStarted.has(`${url}@${state.head}`) && !await isHeldForReviewOnly(context, url, state);
}

/**
 * Asks the arm bot to arm the pull request whose head carries an approval, unless it was asked for this head already, or refused less than {@link STACK_MERGE_ASK_AGAIN_MS} ago. A made ask is recorded on the carry (on disk) and in
 * `stackMergeAsked`, so the stack merge's sweep does not ask again at once; a refused one is logged and made again on a later look. Returns whether the memory changed.
 * The arm bot re-reads the pull request and trusts nothing the ask says.
 * @param context the pool's context
 * @param arm the pull request, the head the approval carries to, and the approval carried to it
 * @param arm.url the pull request
 * @param arm.head the head the approval carries to
 * @param arm.carried the approval carried to the head
 */
async function armCarriedHead(context: PoolContext, { url, head, carried }: ArmedCarry): Promise<boolean> {
  const key = `${url}@${head}`;
  if (isAskedOrRefusedRecently(context, key, carried) || isNotToBeAsked(context, url, key)) return false;
  const carry = `${url}: approved at equal patch: the approval at ${carried.from.slice(0, 8)} stands for ${head.slice(0, 8)}, so no reviewer was started`;
  const asked = await attemptAsync(() => requestArmBot(context, url));
  if (!asked.ok) return isRefusedArmBot(context, key, `${carry}, and the arm bot could not be asked to arm it (${messageOf(asked.error)}); it is asked again on a later look`);
  recordArmAsk(context, { url, head, key, carried });
  log(`${carry} and the arm bot was asked to arm it`);
  return true;
}

function isAskedOrRefusedRecently(context: PoolContext, key: string, carried: Carried): boolean {
  const refused = askedOf(context).refusedAt.get(key);
  return carried.asked !== undefined || (refused !== undefined && context.now() - refused < STACK_MERGE_ASK_AGAIN_MS);
}

async function requestArmBot(context: PoolContext, url: string): Promise<void> {
  const request = stackMergeRequestOf(url);
  if (request === null) throw new Error("it is not a GitHub pull request address");
  if (context.codeHost.requestStackMerge === undefined) throw new Error("the code host cannot ask the arm bot");
  await context.codeHost.requestStackMerge(request);
}

function isRefusedArmBot(context: PoolContext, key: string, line: string): boolean {
  askedOf(context).refusedAt.set(key, context.now());
  log(line);
  return false;
}

function recordArmAsk(context: PoolContext, { url, head, key, carried }: ArmRecord): void {
  askedOf(context).refusedAt.delete(key);
  context.reviewerMemory.carried.set(key, { ...carried, asked: context.now() });
  context.stackMergeAsked.set(url, { head, at: context.now() });
}

/**
 * Whether a person holds the pull request at `url`, by `ctx`'s record, which is then said and waited on for `key` as a refused ask is.
 * @param context The pool context.
 */
function isNotToBeAsked(context: PoolContext, url: string, key: string): boolean {
  const held = askRefusal(context.settings.stateDir, url);
  if (held === null) return false;
  askedOf(context).refusedAt.set(key, context.now());
  log(`${url}: the arm bot is not asked to arm it: ${held}`);
  return true;
}

/**
 * Whether the carried approval still stands in what the host read: the reviewer's newest review is not a dismissal, and an approval of its still sits at a commit other than the head (`canCarry`'s own test, since the commit GitHub attached a
 * review to need not be the one its opener named). A person who dismissed it, or a ruleset that did, takes the carry back, so the head is reviewed as any head with no verdict is.
 * @param state the head's review state
 */
function isStillStanding(state: ReviewState): boolean {
  const own = state.reviews.filter((review) => isReviewerAuthor(review.author) && review.state !== "COMMENTED").toSorted((a, b) => b.at - a.at);
  return own[0]?.state !== "DISMISSED" && canCarry(state);
}

/**
 * The approval at an equal patch the code host reads for the head, or null when it has none, cannot say, has said before that there is none, or could not answer less than {@link UNREAD_ASK_AGAIN_MS} ago. Never throws.
 * Only an approval is carried, never a block: a block at an equal patch keeps the re-review and stand-off paths.
 * @param context the pool's context
 * @param ask the pull request, the head the approval is read for, and the key the memory keys them by
 * @param ask.url the pull request
 * @param ask.head the head the approval is read for
 * @param ask.key the pull request and head, as the memory keys them
 */
async function standingApproval(context: PoolContext, { url, head, key }: UrlHeadKey): Promise<Carried | null> {
  const read = context.codeHost.readEqualPatchApproval;
  const { none, unreadAt } = askedOf(context);
  const unread = unreadAt.get(key);
  const isAskedLately = unread !== undefined && context.now() - unread < UNREAD_ASK_AGAIN_MS;
  if (isAskedLately || read === undefined || none.has(key)) return null;
  const answer = await readApproval(context, read, { url, head });
  if (answer === null) unreadAt.set(key, context.now());
  else unreadAt.delete(key);
  if (answer === "none") none.add(key);
  return answer === null || answer === "none" ? null : { from: answer.commit, review: answer.review, at: context.now() };
}

async function readApproval(context: PoolContext, read: EqualPatchRead, at: PatchHead): Promise<EqualPatchApproval | "none" | null> {
  try {
    return await answeredApproval(context, read, at);
  } catch (error) {
    noteUnreadApproval(context, at, error);
    return null;
  }
}

/** The code host's answer for the head, with an answer told to the rule of repeated reads. It asks `read` for the pull request at `url` and `head`, on the board of `context`. */
async function answeredApproval(context: PoolContext, read: EqualPatchRead, { url, head }: PatchHead): Promise<EqualPatchApproval | "none" | null> {
  const answer = await read(url, head, reviewerLogin());
  if (answer !== null) readAnswered(context, `equal-patch ${url}@${head}`);
  return answer;
}

/** Tells the rule of repeated reads that the approval at an equal patch could not be read. It names the pull request (`url`), the `head` and the `error`, on the board of `context`. */
function noteUnreadApproval(context: PoolContext, { url, head }: PatchHead, error: unknown): void {
  const words = `${url}: whether an approval stands at an equal patch of ${head.slice(0, 8)} could not be read (${messageOf(error)}); a later look asks again`;
  readMissed(context, { key: `equal-patch ${url}@${head}`, service: "github", words, undone: "approvals at an equal patch are not carried", everyMs: UNREAD_ASK_AGAIN_MS });
}
