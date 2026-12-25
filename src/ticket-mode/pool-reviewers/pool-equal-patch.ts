// @ts-check
/** The board never merges: it only asks the arm bot to arm a pull request. */
import { log, messageOf } from "../pool/pool-state.ts";
import { askRefusal } from "../merge-holds/person.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { isReviewerAuthor, reviewerLogin, type ReviewState, isReviewPostedAt } from "../reviewer-port/reviewer-port.ts";
import type { Carried } from "../reviewer-port/reviewer-memory-file.types.ts";
import { STACK_MERGE_ASK_AGAIN_MS, stackMergeRequestOf } from "../stacked-pulls/stack-merge.ts";
import type { EqualPatchApproval } from "../../plugins/contracts/equal-patch.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { isHeldForReviewOnly } from "./pool-approval-coverage.ts";

/**
 * What a pool remembers while it runs, by `url@head`: the heads the code host said have no approval at an equal patch (a head's patch never changes, so that answer holds), when a read last could not answer (asked again only after
 * {@link UNREAD_ASK_AGAIN_MS}), and when the arm bot last refused an ask.
 */
type Asked = { none: Set<string>; unreadAt: Map<string, number>; refusedAt: Map<string, number> };

/** How long a head whose patch read could not answer (an empty diff, a compare that failed) waits before it is read again: the reads are a few calls, and the early pass looks every minute. */
const UNREAD_ASK_AGAIN_MS = 5 * 60_000;

const ASKED = new WeakMap<PoolContext, Asked>();

const askedOf = (ctx: PoolContext): Asked => {
  const held = ASKED.get(ctx) ?? { none: new Set<string>(), unreadAt: new Map<string, number>(), refusedAt: new Map<string, number>() };
  ASKED.set(ctx, held);
  return held;
};

/**
 * Whether the head is worth asking about: no review of the reviewer's is posted at it, and its approval sits at another commit. The read costs nothing on the common path: a head with no earlier approval, or one already reviewed,
 * asks the code host nothing.
 * @param state the head's review state
 */
const mayCarry = (state: ReviewState): boolean =>
  !isReviewPostedAt(state.reviews, state.head) && state.reviews.some((review) => isReviewerAuthor(review.author) && review.state === "APPROVED" && review.commit !== state.head);

/**
 * Whether the head of `state` carries the reviewer's approval from an earlier commit with an equal patch, recording the carry when the code host says one stands and asking the arm bot once for it. A head
 * whose checks have not settled is not asked about before a reviewer was started for it, as no reviewer would start for it either.
 * A stacked pull request rebased onto main after the one below it merged has a new head with the same patch, and the verdict door refuses a second review at an equal patch, so a reviewer started for it posts nothing and no review event arms it: the pull request would sit approved until a person dispatched it. The board decides, not the reviewer, so it asks the code host before it starts one.
 * An ended reviewer's verdict owed for the head is over once the approval carries, so nothing is re-posted, prompted or said as not posted.
 * @param ctx the pool's context
 * @param url the pull request
 * @param given the head's review state and the writer of the reviewer memory
 * @param given.state the head's review state
 * @param given.remember writes the reviewer memory
 */
export async function carryEqualPatchApproval(ctx: PoolContext, url: string, given: { state: ReviewState; remember: () => void }): Promise<boolean> {
  const { state, remember } = given;
  const { head } = state;
  const key = `${url}@${head}`;
  const { carried } = ctx.reviewerMemory;
  const held = carried.get(key);
  if (held !== undefined && !stillStands(state)) return dropStaleCarry({ carried, url, key, held, state, remember });
  const carry = held ?? (await approvalToCarry(ctx, { url, state, remember }));
  if (carry === null) return false;
  if (await armCarriedHead(ctx, { url, head, carried: carry })) remember();
  return true;
}

function dropStaleCarry({ carried, url, key, held, state, remember }: { carried: Map<string, Carried>; url: string; key: string; held: Carried; state: ReviewState; remember: () => void }): boolean {
  carried.delete(key);
  remember();
  log(`${url}: the approval at ${held.from.slice(0, 8)} carried to ${state.head.slice(0, 8)} no longer stands, so the head is reviewed`);
  return false;
}

async function approvalToCarry(ctx: PoolContext, { url, state, remember }: { url: string; state: ReviewState; remember: () => void }): Promise<Carried | null> {
  const { head } = state;
  const key = `${url}@${head}`;
  const { carried, reposts } = ctx.reviewerMemory;
  if (await cannotCarry(ctx, url, state)) return null;
  const standing = await standingApproval(ctx, { url, head, key });
  if (standing === null) return null;
  carried.set(key, standing);
  reposts.delete(key);
  remember();
  return standing;
}

/** Whether no approval may carry to the head of `state`, the pull request at `url` in the pool `ctx`: one unsettled with no reviewer started is not asked about, unless the board's review hold is all that keeps it so (HEY-391), where a reviewer's verdict would be refused. */
async function cannotCarry(ctx: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  if (!mayCarry(state)) return true;
  return !state.settled && !ctx.reviewerStarted.has(`${url}@${state.head}`) && !await isHeldForReviewOnly(ctx, url, state);
}

/**
 * Asks the arm bot to arm the pull request whose head carries an approval, unless it was asked for this head already, or refused less than {@link STACK_MERGE_ASK_AGAIN_MS} ago. A made ask is recorded on the carry (on disk) and in
 * `stackMergeAsked`, so the stack merge's sweep does not ask again at once; a refused one is logged and made again on a later look. Returns whether the memory changed.
 * The arm bot re-reads the pull request and trusts nothing the ask says.
 * @param ctx the pool's context
 * @param arm the pull request, the head the approval carries to, and the approval carried to it
 * @param arm.url the pull request
 * @param arm.head the head the approval carries to
 * @param arm.carried the approval carried to the head
 */
async function armCarriedHead(ctx: PoolContext, { url, head, carried }: { url: string; head: string; carried: Carried }): Promise<boolean> {
  const key = `${url}@${head}`;
  if (isAskedOrRefusedRecently(ctx, key, carried) || isNotToBeAsked(ctx, url, key)) return false;
  const carry = `${url}: approved at equal patch: the approval at ${carried.from.slice(0, 8)} stands for ${head.slice(0, 8)}, so no reviewer was started`;
  const asked = await attemptAsync(() => requestArmBot(ctx, url));
  if (!asked.ok) return refusedArmBot(ctx, key, `${carry}, and the arm bot could not be asked to arm it (${messageOf(asked.error)}); it is asked again on a later look`);
  recordArmAsk(ctx, { url, head, key, carried });
  log(`${carry} and the arm bot was asked to arm it`);
  return true;
}

function isAskedOrRefusedRecently(ctx: PoolContext, key: string, carried: Carried): boolean {
  const refused = askedOf(ctx).refusedAt.get(key);
  return carried.asked !== undefined || (refused !== undefined && ctx.now() - refused < STACK_MERGE_ASK_AGAIN_MS);
}

async function requestArmBot(ctx: PoolContext, url: string): Promise<void> {
  const request = stackMergeRequestOf(url);
  if (request === null) throw new Error("it is not a GitHub pull request address");
  if (ctx.codeHost.requestStackMerge === undefined) throw new Error("the code host cannot ask the arm bot");
  await ctx.codeHost.requestStackMerge(request);
}

function refusedArmBot(ctx: PoolContext, key: string, line: string): boolean {
  askedOf(ctx).refusedAt.set(key, ctx.now());
  log(line);
  return false;
}

function recordArmAsk(ctx: PoolContext, { url, head, key, carried }: { url: string; head: string; key: string; carried: Carried }): void {
  askedOf(ctx).refusedAt.delete(key);
  ctx.reviewerMemory.carried.set(key, { ...carried, asked: ctx.now() });
  ctx.stackMergeAsked.set(url, { head, at: ctx.now() });
}

/** Whether a person holds the pull request at `url`, by `ctx`'s record, which is then said and waited on for `key` as a refused ask is. */
function isNotToBeAsked(ctx: PoolContext, url: string, key: string): boolean {
  const held = askRefusal(ctx.settings.stateDir, url);
  if (held === null) return false;
  askedOf(ctx).refusedAt.set(key, ctx.now());
  log(`${url}: the arm bot is not asked to arm it: ${held}`);
  return true;
}

/**
 * Whether the carried approval still stands in what the host read: the reviewer's newest review is not a dismissal, and an approval of its still sits at a commit other than the head (`mayCarry`'s own test, since the commit GitHub attached a
 * review to need not be the one its opener named). A person who dismissed it, or a ruleset that did, takes the carry back, so the head is reviewed as any head with no verdict is.
 * @param state the head's review state
 */
function stillStands(state: ReviewState): boolean {
  const own = state.reviews.filter((review) => isReviewerAuthor(review.author) && review.state !== "COMMENTED").sort((a, b) => b.at - a.at);
  return own[0]?.state !== "DISMISSED" && mayCarry(state);
}

/**
 * The approval at an equal patch the code host reads for the head, or null when it has none, cannot say, has said before that there is none, or could not answer less than {@link UNREAD_ASK_AGAIN_MS} ago. Never throws.
 * Only an approval is carried, never a block: a block at an equal patch keeps the re-review and stand-off paths.
 * @param ctx the pool's context
 * @param ask the pull request, the head the approval is read for, and the key the memory keys them by
 * @param ask.url the pull request
 * @param ask.head the head the approval is read for
 * @param ask.key the pull request and head, as the memory keys them
 */
async function standingApproval(ctx: PoolContext, { url, head, key }: { url: string; head: string; key: string }): Promise<Carried | null> {
  const read = ctx.codeHost.readEqualPatchApproval;
  const { none, unreadAt } = askedOf(ctx);
  const unread = unreadAt.get(key);
  const askedLately = unread !== undefined && ctx.now() - unread < UNREAD_ASK_AGAIN_MS;
  if (read === undefined || none.has(key) || askedLately) return null;
  const answer = await readApproval(read, url, head);
  if (answer === null) unreadAt.set(key, ctx.now());
  else unreadAt.delete(key);
  if (answer === "none") none.add(key);
  return answer === null || answer === "none" ? null : { from: answer.commit, review: answer.review, at: ctx.now() };
}

async function readApproval(read: NonNullable<PoolContext["codeHost"]["readEqualPatchApproval"]>, url: string, head: string): Promise<EqualPatchApproval | "none" | null> {
  try {
    return await read(url, head, reviewerLogin());
  } catch (err) {
    log(`${url}: whether an approval stands at an equal patch of ${head.slice(0, 8)} could not be read (${messageOf(err)}); a later look asks again`);
    return null;
  }
}
