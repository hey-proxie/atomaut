// @ts-check
/**
 * The look at the pull requests a person handed the board (`follow_pr`): the start of the reviewer on each green head, and what waits on a person.
 *
 * NO POLLER OF ITS OWN. It runs after the board's own look for green heads, on that sweep's minute and on a delivery's hint (`pool.ts`, `change-hints/pool-reads.ts`), and reads through the code host's same snapshot.
 *
 * THE START IS `review`'s (`reviewByHand`), with its refusals and under its one-look-at-a-time hold, so a sweep and this look never start two. A head is asked for once: what was started, or found on it already, is kept in the record. A start that
 * was refused started nothing, and is tried again after {@link RETRY_MS} or at the next head.
 *
 * A BLOCKED HEAD WHOSE BODY CHANGED since its review is reviewed again (HEY-363), with `restart`, once for each changed body.
 *
 * A HEAD THE MERGE QUEUE THROWS OUT is put back once and told (HEY-361, `queue-requeue.ts`).
 *
 * It ends by itself when the pull request is merged or closed, and when a run of the board takes it. A read that failed changes nothing: the last look stands.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { levelLine } from "../../lib/level-line.ts";
import { setSignals, loadSignals, type BoardSignal, type BoardSignalKind } from "../board-signals/store.ts";
import { OTHER_RED } from "../body-checks/body-rerun.ts";
import { readBodyRed } from "../body-checks/read.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { samePull } from "../board-view/pull-url.ts";
import { reviewNoteOf } from "../merge-holds/person.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { waitsOnlyForReview } from "../pool-reviewers/pool-approval-coverage.ts";
import { bodyDigest } from "../pool-reviewers/body-digest.ts";
import { HandReviewRefusal, reviewByHand } from "../pool-reviewers/pool-review-by-hand.ts";
import { bodyChangedSinceReview, stillBlockedAt } from "../pool-reviewers/pool-reviewers.ts";
import { forgetEarlierHolds, holdAt, holdLine, holdProblem } from "../paperwork/followed-hold.ts";
import { recordSendBacks } from "../paperwork/gate.ts";
import { bodyOf } from "../pool-reviewers/review-brief.ts";
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import { log } from "../pool/pool-state.ts";
import { reviewPostedAt, reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import { recordsOfPull, withoutUnacquired } from "../unacquired-jobs/pull.ts";
import { waitSentences } from "../unacquired-jobs/words.ts";
import { bodyActOf, type FollowedRead, problemWords, stateLine } from "./problem.ts";
import type { Told } from "./queue-removal.ts";
import { watchQueue } from "./queue-requeue.ts";
import { dropFollowed, type FollowedLook, type FollowedProblem, type FollowedPull, keepLook, loadFollowed } from "./store.ts";

/** How long after a refused start the same head is asked for again: 15 minutes. */
export const RETRY_MS = 15 * 60_000;

/** The feedback is read with no account of the board's own left out: only its checks, its base and its state are used. */
const NO_ACCOUNT = "";

/** What an item says to do when a review, a check or a conflict waits. */
const REVIEW_ACT = "push a fix, or the answer to a decision, and the board reviews the new head once its checks are green; requested changes of the description alone are answered by editing it, with no commit";

/** The kinds of item a followed pull request is listed as: one a person acts on, and one that is only watched. */
const KINDS = { acted: "followed-pull", watched: "followed-pull-waiting" } as const satisfies Record<string, BoardSignalKind>;

/** The looks under way, per board: each waits for the one before, since the sweep, a delivery and a person's call may ask at once. */
const LOOKING = new WeakMap<PoolContext, Promise<void>>();

/** What was asked of the reviewer at a head: kept in the look. */
type Asked = Pick<FollowedLook, "asked" | "askedBody" | "refused">;

/**
 * Look at the followed pull requests, all of them or those at `urls`, and bring `needs_attention`'s items up to date. A look that fails is logged, and never stops the next pull request's.
 * @param ctx the board
 * @param urls the pull requests to look at, all when left out
 */
export function lookAtFollowed(ctx: PoolContext, urls?: readonly string[]): Promise<void> {
  const mine = (LOOKING.get(ctx) ?? Promise.resolve()).then(() => lookAtEach(ctx, urls));
  LOOKING.set(ctx, mine.catch(() => undefined));
  return mine;
}

/** The looks of one {@link lookAtFollowed} on `ctx`, of the pull requests at `urls` or of all. */
async function lookAtEach(ctx: PoolContext, urls: readonly string[] | undefined): Promise<void> {
  const followed = loadFollowed(ctx.settings.stateDir).filter(({ url }) => urls === undefined || urls.some((asked) => samePull(asked, url)));
  for (const pull of followed) {
    const looked = await attemptAsync(() => lookAt(ctx, pull));
    if (!looked.ok) log(`followed: ${pullLabel(pull.url)} could not be looked at, and the next sweep asks again: ${messageOf(looked.error)}`);
  }
  writeFollowedSignals(ctx);
}

/** One look at the followed `pull` on `ctx`: its end, or the start its head owes and what is recorded of it. */
async function lookAt(ctx: PoolContext, pull: FollowedPull): Promise<void> {
  const holder = heldBy(ctx, pull.url);
  if (holder !== undefined) return endFollowing(ctx, pull.url, `${holder.ticket.key}'s run holds it now`);
  const feedback = await feedbackOf(ctx, pull.url);
  if (feedback === null) return;
  if (feedback.state !== "open") return endFollowing(ctx, pull.url, `it is ${feedback.state}`);
  const state = await ctx.codeHost.readReviewState(pull.url);
  if (state === null || ctx.reviewer === undefined) return;
  recordSendBacks(ctx, pull.url, state.reviews);
  if (feedback.head !== null && feedback.head !== state.head) return;
  await lookAtHead(ctx, pull, await readOf(ctx, pull.url, { state, feedback }));
}

/** The feedback of the pull request at `url` on `ctx`, without the jobs no runner took (HEY-394), or null when it cannot be read. */
async function feedbackOf(ctx: PoolContext, url: string): ReturnType<PoolContext["codeHost"]["readPullFeedback"]> {
  const read = await ctx.codeHost.readPullFeedback(url, NO_ACCOUNT);
  return read === null ? null : withoutUnacquired(ctx, url, read);
}

/** The look's reads of the pull request at `url` on `ctx`: the `state` and `feedback` read already, whether it waits only for its review, and else what its red checks are to its description. */
async function readOf(ctx: PoolContext, url: string, { state, feedback }: Pick<FollowedRead, "state" | "feedback">): Promise<FollowedRead> {
  const isWaitingForReview = await waitsOnlyForReview(ctx, url, state);
  const body = feedback.failing.length === 0 || isWaitingForReview ? OTHER_RED : await readBodyRed(ctx, url, feedback);
  return { state, feedback, isWaitingForReview, body };
}

/** Ask for the review the head of `read` owes, and record how the followed `pull` stands on `ctx`. */
async function lookAtHead(ctx: PoolContext, pull: FollowedPull, read: FollowedRead): Promise<void> {
  const { head } = read.state;
  forgetEarlierHolds(ctx, pull.url, head);
  const asked = await askOwed(ctx, pull, read);
  const queue = await watchQueue(ctx, pull.url, { read, kept: pull.look?.queue, retryMs: RETRY_MS });
  const { problem, words } = standingOf(ctx, pull, { read, told: queue?.told, held: reviewNoteOf(ctx.settings.stateDir, pull.url) });
  keepLook(ctx.settings.stateDir, pull.url, { head, state: stateLine(read, { words, ...asked }), problem, ...asked, ...(queue === undefined ? {} : { queue }) });
}

/**
 * How `pull` stands at the head of `read`: the `problem` that waits on a person, its paperwork hold among the causes once it is old, and the `words` of its one line, in which a hold is only counted.
 * @param ctx the board
 * @param pull the followed pull request
 * @param found the look's reads, what is `told` of the merge queue, and a review's hold (`held`)
 */
function standingOf(ctx: PoolContext, pull: FollowedPull, found: Readonly<{ read: FollowedRead; told: Told | undefined; held: string | null }>): Readonly<{ problem: FollowedProblem | null; words: string | null }> {
  const records = recordsOfPull(ctx, pull.url);
  const waits = waitSentences(records.filter(({ view }) => view?.state !== "spent"));
  const problem = withSpent(ctx, pull, { problem: problemOf(ctx, pull, found), records, head: found.read.state.head });
  const hold = holdAt(ctx, pull.url, found.read.state.head);
  if (hold === null) return { problem, words: joined(waits, problem?.words ?? found.held) };
  const others = { causes: problem?.words ?? null, act: problem?.act ?? REVIEW_ACT };
  const line = [others.causes ?? found.held, holdLine(hold)].filter((words) => words !== null).join("; ");
  return { problem: holdProblem(pull.url, { hold, others, now: ctx.now() }) ?? problem, words: joined(waits, line) };
}

const joined = (...parts: readonly (string | null)[]): string | null => parts.filter((part) => part !== null).join("; ") || null;

/** `problem`, with what `records` say of a run of `pull` that is out of tries for a machine (HEY-394), which is then what waits on a person at `head` on `ctx`. */
function withSpent(ctx: PoolContext, pull: FollowedPull, { problem, records, head }: Readonly<{ problem: FollowedProblem | null; records: ReturnType<typeof recordsOfPull>; head: string }>): FollowedProblem | null {
  const spent = waitSentences(records.filter(({ view }) => view?.state === "spent"));
  if (spent === null) return problem;
  const words = joined(spent, problem?.words ?? null)!;
  return { words, since: sinceOf(pull, { head, words }) ?? ctx.now(), act: problem?.act ?? `rerun_checks(pull: "${pull.url}")` };
}

/** What waits on a person about `pull`, or is only watched, at the head of `read`, with what is `told` of the merge queue, or null; a review's hold (`held`) is said beside it, and is no cause of its own. Its time is `ctx`'s when the words are new. The removal's own words on what to do stand only when it is the one cause. */
function problemOf(ctx: PoolContext, pull: FollowedPull, { read, told, held }: Readonly<{ read: FollowedRead; told: Told | undefined; held: string | null }>): FollowedProblem | null {
  const causes = problemWords(read, told?.words ?? null);
  if (causes === null) return null;
  const words = held === null ? causes : `${causes}; ${held}`;
  const act = told !== undefined && told.words === causes ? { act: told.act } : bodyActOf(read, causes, pull.url);
  return { words, since: sinceOf(pull, { head: read.state.head, words }) ?? ctx.now(), ...act };
}

/**
 * Ask for the review the head of `read` owes the followed `pull`, a first one or a re-review of a changed body, and answer what to record of it.
 * @param ctx the pool
 * @param pull the followed pull request
 * @param read the look's reads
 */
async function askOwed(ctx: PoolContext, pull: FollowedPull, read: FollowedRead): Promise<Asked> {
  const { head } = read.state;
  const before = askedBefore(pull, head);
  if (owesReview(ctx, pull, read)) return askReview(ctx, pull.url, { head, before });
  const body = owedBody(ctx, pull, read);
  return body === null ? before : askReview(ctx, pull.url, { head, before, body });
}

/**
 * What was asked before of a followed pull request, by its last `look`, as far as it holds at `head`: the body a re-review was asked for is another head's to forget. PURE.
 * @param pull the followed pull request
 * @param pull.look what the last look found
 * @param head the head the pull request is at
 */
function askedBefore({ look }: FollowedPull, head: string): Asked {
  const askedBody = look?.head === head ? look.askedBody : undefined;
  return { asked: look?.asked ?? null, ...(askedBody === undefined ? {} : { askedBody }), refused: look?.refused ?? null };
}

/** Whether the head of `pull`, read as `state`, is one to ask a review for on `ctx`: its checks are green, or wait only for that review (`isWaitingForReview`), no review is on it, and it was not asked for before, nor refused less than {@link RETRY_MS} ago. */
function owesReview(ctx: PoolContext, pull: FollowedPull, { state, isWaitingForReview }: FollowedRead): boolean {
  if (!(state.settled || isWaitingForReview) || reviewPostedAt(state.reviews, state.head)) return false;
  const { asked, refused } = askedBefore(pull, state.head);
  const edited = refused?.body !== undefined && refused.body !== bodyDigest(bodyOf(state));
  return asked !== state.head && !(refused?.head === state.head && ctx.now() < refused.retryAt && !edited);
}

/**
 * The digest of the body a re-review of the blocked head of `read` is owed for, or null when none is: the reviewer said it can give no verdict (HEY-275), the body is unchanged, was asked for already, or was refused less than {@link RETRY_MS} ago.
 * @param ctx the pool
 * @param pull the followed pull request
 * @param read the look's reads
 * @param read.state what the code host says of it
 * @param read.isWaitingForReview whether it waits only for its review
 */
function owedBody(ctx: PoolContext, pull: FollowedPull, { state, isWaitingForReview }: FollowedRead): string | null {
  const isBlocked = (state.settled || isWaitingForReview) && reviewVerdict(state.reviews, state.head) === "not-convinced";
  if (!isBlocked || stillBlockedAt(ctx, pull.url, state) || !bodyChangedSinceReview(ctx, pull.url, state)) return null;
  const body = bodyDigest(bodyOf(state));
  return wasAsked(ctx, pull, { head: state.head, body }) ? null : body;
}

/** Whether the re-review of `head` of `pull` for the body with digest `body` was asked for already on `ctx`, or refused less than {@link RETRY_MS} ago. */
function wasAsked(ctx: PoolContext, pull: FollowedPull, { head, body }: Readonly<{ head: string; body: string }>): boolean {
  const { askedBody, refused } = askedBefore(pull, head);
  if (askedBody === body) return true;
  const isSameRefusal = refused?.head === head && refused.body === body;
  return isSameRefusal && ctx.now() < refused.retryAt;
}

/** Ask for the review of `head` of the pull request at `url` on `ctx`, a re-review when `body` names the changed body it is for, and answer what to record of it beside what was asked `before`: that it was asked for, or the refusal. */
async function askReview(ctx: PoolContext, url: string, { head, before, body }: Readonly<{ head: string; before: Asked; body?: string }>): Promise<Asked> {
  try {
    await askSaying(ctx, url, { head, restart: body !== undefined });
    return body === undefined ? { asked: head, refused: null } : { asked: before.asked, askedBody: body, refused: null };
  } catch (err) {
    return refusalOf(ctx, err, { url, head, before, body });
  }
}

/** What to record of a start the reviewer refused with `err` on `ctx`, of the ask for `head` and `body` of `url` beside what was asked `before`. THROWS `err` when it is anything but a refusal. */
function refusalOf(ctx: PoolContext, err: unknown, { url, head, before, body }: Readonly<{ url: string; head: string; before: Asked; body: string | undefined }>): Asked {
  if (!(err instanceof HandReviewRefusal)) throw err;
  const refused = { head, words: err.message, retryAt: ctx.now() + RETRY_MS };
  if (body !== undefined) return { ...before, refused: { ...refused, body } };
  return { asked: null, refused: { ...refused, ...heldBodyOf(ctx, url, head) } };
}

/** The digest of the body that `ctx` held `head` of `url` back for its paperwork with (HEY-375), so an edit asks again at once; nothing for a head held for anything else. */
function heldBodyOf(ctx: PoolContext, url: string, head: string): Readonly<{ body?: string }> {
  const body = ctx.reviewerReposts.get(`${url}@${head}`)?.blocked?.body;
  return body === undefined ? {} : { body };
}

/** Ask for the review as `review` does on `ctx`, with its `restart` for a re-review, and say what came of it for `head` of the pull request at `url` in the board's log: no error, also when the host has no room yet and the start waits. THROWS {@link HandReviewRefusal} as it does. */
async function askSaying(ctx: PoolContext, url: string, { head, restart }: Readonly<{ head: string; restart: boolean }>): Promise<void> {
  const { said } = await reviewByHand(ctx, url, { restart });
  log(levelLine(`followed: ${pullLabel(url)} at ${head.slice(0, 8)}: ${said}`, "info"));
}

/** Since when the problem of `now` has stood: the time the last `look` recorded when it had the same words at the same head, else undefined. PURE. */
const sinceOf = ({ look }: FollowedPull, now: Readonly<{ head: string; words: string }>): number | undefined =>
  (look?.head === now.head && look.problem?.words === now.words ? look.problem.since : undefined);

/** Follow the pull request at `url` no more on `ctx`, and say `why` in the board's log. */
function endFollowing(ctx: PoolContext, url: string, why: string): void {
  if (dropFollowed(ctx.settings.stateDir, url)) log(`followed: ${pullLabel(url)} is followed no more: ${why}`);
}

/**
 * Write `needs_attention`'s items for the followed pull requests from the record: one for each with a problem, under "watching" while its description's rerun is to come. The file is written only when they changed.
 * @param ctx the board
 */
export function writeFollowedSignals(ctx: PoolContext): void {
  const { stateDir } = ctx.settings;
  const signals = loadFollowed(stateDir).flatMap(signalOf);
  const last = loadSignals(stateDir).filter(({ kind }) => Object.values<BoardSignalKind>(KINDS).includes(kind));
  if (JSON.stringify(signals) !== JSON.stringify(last)) setSignals(stateDir, "followed-pulls", signals);
}

/** The item of the followed pull request at `url`, as a list of one, or none when its last `look` found nothing to say. PURE. */
function signalOf({ url, look }: FollowedPull): BoardSignal[] {
  if (look === null || look.problem === null) return [];
  const { words, since, act: own = REVIEW_ACT, isWaiting } = look.problem;
  const act = `${own}; or follow_pr(pull: "${url}", stop: true, confirm: true) ends the following`;
  return [{ kind: isWaiting === true ? KINDS.watched : KINDS.acted, key: null, target: url, since, reason: `${pullLabel(url)} at ${look.head.slice(0, 7)} ${words}`, act }];
}
