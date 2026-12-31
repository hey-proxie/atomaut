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
import { holdWhileRunning, startAfter } from "../../lib/running-work.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import { logListings } from "../board-signals/listing-log.ts";
import type { BoardSignalKind } from "../board-signals/store.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { isSamePull } from "../board-view/pull-url.ts";
import { OTHER_RED } from "../body-checks/body-rerun.ts";
import { readBodyRed } from "../body-checks/read.ts";
import { reviewNoteOf } from "../merge-holds/person.ts";
import { forgetEarlierHolds, holdAt, holdLine, holdProblem } from "../paperwork/followed-hold.ts";
import { recordSendBacks } from "../paperwork/gate.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import { bodyDigest } from "../pool-reviewers/body-digest.ts";
import { isWaitingOnlyForReview } from "../pool-reviewers/pool-approval-coverage/waiting-for-review.ts";
import { reviewByHand } from "../pool-reviewers/pool-review-by-hand.ts";
import { HandReviewRefusalError } from "../pool-reviewers/pool-review-by-hand/hand-refusal.ts";
import { isBodyChangedSinceReview } from "../pool-reviewers/rereview-starts/answers-since.ts";
import { bodyOf } from "../pool-reviewers/review-brief.ts";
import { isStillBlockedAt } from "../pool-reviewers/reviewer-start-attempts/head-holds.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { isReviewPostedAt, reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import { recordsOfPull, withoutUnacquired } from "../unacquired-jobs/pull.ts";
import { waitSentences } from "../unacquired-jobs/words.ts";
import type { Asked, AskedBody, FoundOf, HeldBody, RefusalInput, ReviewAsk, SayingAsk, SinceKey, SpentInput, StandingResult } from "./look.types.ts";
import { bodyActOf, problemWords, stateLine } from "./problem.ts";
import type { FollowedRead } from "./problem.types.ts";
import { watchQueue } from "./queue-requeue.ts";
import { dropFollowed, keepLook, loadFollowed } from "./store.ts";
import type { FollowedProblem, FollowedPull } from "./store.types.ts";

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

/**
 * Look at the followed pull requests, all of them or those at `urls`, and bring `needs_attention`'s items up to date. A look that fails is logged, and never stops the next pull request's.
 * @param context the board
 * @param urls the pull requests to look at, all when left out
 */
export function lookAtFollowed(context: PoolContext, urls?: readonly string[]): Promise<void> {
  const look = () => lookAtEach(context, urls);
  const earlier = LOOKING.get(context);
  return holdWhileRunning(LOOKING, context, earlier === undefined ? look() : startAfter(earlier, look));
}

/** The looks of one {@link lookAtFollowed} on `context`, of the pull requests at `urls` or of all. */
async function lookAtEach(context: PoolContext, urls: readonly string[] | undefined): Promise<void> {
  const followed = loadFollowed(context.settings.stateDir).filter(({ url }) => urls === undefined || urls.some((asked) => isSamePull(asked, url)));
  for (const pull of followed) {
    const looked = await attemptAsync(() => lookAt(context, pull));
    if (looked.ok) readAnswered(context, `followed ${pull.url}`);
    else readMissed(context, { key: `followed ${pull.url}`, service: "github", words: `followed: ${pullLabel(pull.url)} could not be looked at, and the next sweep asks again: ${messageOf(looked.error)}`, undone: "followed pull requests are not looked at" });
  }
  writeFollowedSignals(context);
}

/** One look at the followed `pull` on `context`: its end, or the start its head owes and what is recorded of it. */
async function lookAt(context: PoolContext, pull: FollowedPull): Promise<void> {
  const holder = heldBy(context, pull.url);
  if (holder !== undefined) return endFollowing(context, pull.url, `${holder.ticket.key}'s run holds it now`);
  const feedback = await feedbackOf(context, pull.url);
  if (feedback === null) return;
  if (feedback.state !== "open") return endFollowing(context, pull.url, `it is ${feedback.state}`);
  const state = await context.codeHost.readReviewState(pull.url);
  if (state === null || context.reviewer === undefined) return;
  recordSendBacks(context, pull.url, state.reviews);
  if (feedback.head !== null && feedback.head !== state.head) return;
  await lookAtHead(context, pull, await readOf(context, pull.url, { state, feedback }));
}

/** The feedback of the pull request at `url` on `context`, without the jobs no runner took (HEY-394), or null when it cannot be read. */
async function feedbackOf(context: PoolContext, url: string): ReturnType<PoolContext["codeHost"]["readPullFeedback"]> {
  const read = await context.codeHost.readPullFeedback(url, NO_ACCOUNT);
  return read === null ? null : withoutUnacquired(context, url, read);
}

/** The look's reads of the pull request at `url` on `context`: the `state` and `feedback` read already, whether it waits only for its review, and else what its red checks are to its description. */
async function readOf(context: PoolContext, url: string, { state, feedback }: Pick<FollowedRead, "state" | "feedback">): Promise<FollowedRead> {
  const isWaitingForReview = await isWaitingOnlyForReview(context, url, state);
  const body = isWaitingForReview || feedback.failing.length === 0 ? OTHER_RED : await readBodyRed(context, url, feedback);
  return { state, feedback, isWaitingForReview, body };
}

/** Ask for the review the head of `read` owes, and record how the followed `pull` stands on `context`. */
async function lookAtHead(context: PoolContext, pull: FollowedPull, read: FollowedRead): Promise<void> {
  const { head } = read.state;
  forgetEarlierHolds(context, pull.url, head);
  const asked = await askOwed(context, pull, read);
  const queue = await watchQueue(context, pull.url, { read, kept: pull.look?.queue, retryMs: RETRY_MS });
  const { problem, words } = standingOf(context, pull, { read, told: queue?.told, held: reviewNoteOf(context.settings.stateDir, pull.url) });
  keepLook(context.settings.stateDir, pull.url, { head, state: stateLine(read, { words, ...asked }), problem, ...asked, ...(queue !== undefined && { queue }) });
}

/**
 * How `pull` stands at the head of `read`: the `problem` that waits on a person, its paperwork hold among the causes once it is old, and the `words` of its one line, in which a hold is only counted.
 * @param context the board
 * @param pull the followed pull request
 * @param found the look's reads, what is `told` of the merge queue, and a review's hold (`held`)
 */
function standingOf(context: PoolContext, pull: FollowedPull, found: FoundOf): StandingResult {
  const records = recordsOfPull(context, pull.url);
  const waits = waitSentences(records.filter(({ view }) => view?.state !== "spent"));
  const problem = withSpent(context, pull, { problem: problemOf(context, pull, found), records, head: found.read.state.head });
  const hold = holdAt(context, pull.url, found.read.state.head);
  if (hold === null) return { problem, words: joined(waits, problem?.words ?? found.held) };
  const others = { causes: problem?.words ?? null, act: actOnProblem(problem) ?? REVIEW_ACT };
  const line = [others.causes ?? found.held, holdLine(hold)].filter((words) => words !== null).join("; ");
  return { problem: holdProblem(pull.url, { hold, others, now: context.now() }) ?? problem, words: joined(waits, line) };
}

const joined = (...parts: readonly (string | null)[]): string | null => parts.filter((part) => part !== null).join("; ") || null;

/** What `problem` says a person is to do: nothing of one that is only watched, whose act is not for an item a person acts on. */
const actOnProblem = (problem: FollowedProblem | null): string | undefined => (problem?.isWaiting === true ? undefined : problem?.act);

/** `problem`, with what `records` say of a run of `pull` that is out of tries for a machine (HEY-394), which is then what waits on a person at `head` on `context`. */
function withSpent(context: PoolContext, pull: FollowedPull, { problem, records, head }: SpentInput): FollowedProblem | null {
  const spent = waitSentences(records.filter(({ view }) => view?.state === "spent"));
  if (spent === null) return problem;
  const words = problem === null ? spent : `${spent}; ${problem.words}`;
  return { words, since: sinceOf(pull, { head, words }) ?? context.now(), act: actOnProblem(problem) ?? `rerun_checks(pull: "${pull.url}")` };
}

/** What waits on a person about `pull`, or is only watched, at the head of `read`, with what is `told` of the merge queue, or null; a review's hold (`held`) is said beside it, and is no cause of its own. Its time is `context`'s when the words are new. The removal's own words on what to do stand only when it is the one cause. */
function problemOf(context: PoolContext, pull: FollowedPull, { read, told, held }: FoundOf): FollowedProblem | null {
  const causes = problemWords(read, told?.words ?? null);
  if (causes === null) return null;
  const words = held === null ? causes : `${causes}; ${held}`;
  const act = told !== undefined && told.words === causes ? { act: told.act, ...(told.isWaiting === true && { isWaiting: told.isWaiting }) } : bodyActOf(read, causes, pull.url);
  return { words, since: sinceOf(pull, { head: read.state.head, words }) ?? context.now(), ...act };
}

/**
 * Ask for the review the head of `read` owes the followed `pull`, a first one or a re-review of a changed body, and answer what to record of it.
 * @param context the pool
 * @param pull the followed pull request
 * @param read the look's reads
 */
async function askOwed(context: PoolContext, pull: FollowedPull, read: FollowedRead): Promise<Asked> {
  const { head } = read.state;
  const before = askedBefore(pull, head);
  if (isReviewOwed(context, pull, read)) return askReview(context, pull.url, { head, before });
  const body = owedBody(context, pull, read);
  return body === null ? before : askReview(context, pull.url, { head, before, body });
}

/**
 * What was asked before of a followed pull request, by its last `look`, as far as it holds at `head`: the body a re-review was asked for is another head's to forget. PURE.
 * @param pull the followed pull request
 * @param pull.look what the last look found
 * @param head the head the pull request is at
 */
function askedBefore({ look }: FollowedPull, head: string): Asked {
  const askedBody = look?.head === head ? look.askedBody : undefined;
  return { asked: look?.asked ?? null, ...(askedBody !== undefined && { askedBody }), refused: look?.refused ?? null };
}

/** Whether the head of `pull`, read as `state`, is one to ask a review for on `context`: its checks are green, or wait only for that review (`isWaitingForReview`), no review is on it, and it was not asked for before, nor refused less than {@link RETRY_MS} ago. */
function isReviewOwed(context: PoolContext, pull: FollowedPull, { state, isWaitingForReview }: FollowedRead): boolean {
  if (!(isWaitingForReview || state.settled) || isReviewPostedAt(state.reviews, state.head)) return false;
  const { asked, refused } = askedBefore(pull, state.head);
  const isEdited = refused?.body !== undefined && refused.body !== bodyDigest(bodyOf(state));
  return asked !== state.head && (!(refused?.head === state.head && context.now() < refused.retryAt) || isEdited);
}

/**
 * The digest of the body a re-review of the blocked head of `read` is owed for, or null when none is: the reviewer said it can give no verdict (HEY-275), the body is unchanged, was asked for already, or was refused less than {@link RETRY_MS} ago.
 * @param context the pool
 * @param pull the followed pull request
 * @param read the look's reads
 * @param read.state what the code host says of it
 * @param read.isWaitingForReview whether it waits only for its review
 */
function owedBody(context: PoolContext, pull: FollowedPull, { state, isWaitingForReview }: FollowedRead): string | null {
  const isBlocked = (state.settled || isWaitingForReview) && reviewVerdict(state.reviews, state.head) === "not-convinced";
  if (!isBlocked || isStillBlockedAt(context, pull.url, state) || !isBodyChangedSinceReview(context, pull.url, state)) return null;
  const body = bodyDigest(bodyOf(state));
  return wasAsked(context, pull, { head: state.head, body }) ? null : body;
}

/** Whether the re-review of `head` of `pull` for the body with digest `body` was asked for already on `context`, or refused less than {@link RETRY_MS} ago. */
function wasAsked(context: PoolContext, pull: FollowedPull, { head, body }: AskedBody): boolean {
  const { askedBody, refused } = askedBefore(pull, head);
  if (askedBody === body) return true;
  const isSameRefusal = refused?.head === head && refused.body === body;
  return isSameRefusal && context.now() < refused.retryAt;
}

/** Ask for the review of `head` of the pull request at `url` on `context`, a re-review when `body` names the changed body it is for, and answer what to record of it beside what was asked `before`: that it was asked for, or the refusal. */
async function askReview(context: PoolContext, url: string, { head, before, body }: ReviewAsk): Promise<Asked> {
  try {
    await askSaying(context, url, { head, restart: body !== undefined });
    return body === undefined ? { asked: head, refused: null } : { asked: before.asked, askedBody: body, refused: null };
  } catch (error) {
    return refusalOf(context, error, { url, head, before, body });
  }
}

/** What to record of a start the reviewer refused with `error` on `context`, of the ask for `head` and `body` of `url` beside what was asked `before`. THROWS `error` when it is anything but a refusal. */
function refusalOf(context: PoolContext, error: unknown, { url, head, before, body }: RefusalInput): Asked {
  if (!(error instanceof HandReviewRefusalError)) throw error;
  const refused = { head, words: error.message, retryAt: context.now() + RETRY_MS };
  if (body !== undefined) return { ...before, refused: { ...refused, body } };
  return { asked: null, refused: { ...refused, ...heldBodyOf(context, url, head) } };
}

/** The digest of the body that `context` held `head` of `url` back for its paperwork with (HEY-375), so an edit asks again at once; nothing for a head held for anything else. */
function heldBodyOf(context: PoolContext, url: string, head: string): HeldBody {
  const body = context.reviewerReposts.get(`${url}@${head}`)?.blocked?.body;
  return body === undefined ? {} : { body };
}

/** Ask for the review as `review` does on `context`, with its `restart` for a re-review, and say what came of it for `head` of the pull request at `url` in the board's log: no error, also when the host has no room yet and the start waits. THROWS {@link HandReviewRefusalError} as it does. */
async function askSaying(context: PoolContext, url: string, { head, restart }: SayingAsk): Promise<void> {
  const { said } = await reviewByHand(context, url, { restart });
  log(levelLine(`followed: ${pullLabel(url)} at ${head.slice(0, 8)}: ${said}`, "info"));
}

/** Since when the problem of `now` has stood: the time the last `look` recorded when it had the same words at the same head, else undefined. PURE. */
const sinceOf = ({ look }: FollowedPull, now: SinceKey): number | undefined =>
  (look?.head === now.head && look.problem?.words === now.words ? look.problem.since : undefined);

/** Follow the pull request at `url` no more on `context`, and say `why` in the board's log. */
function endFollowing(context: PoolContext, url: string, why: string): void {
  if (dropFollowed(context.settings.stateDir, url)) log(`followed: ${pullLabel(url)} is followed no more: ${why}`);
}

/**
 * Write `needs_attention`'s items for the followed pull requests from the record: one for each with a problem, under "watching" while nothing of it waits on a person: its description's rerun is to come, or the board queued it again. The file is written only when they changed.
 * @param context the board
 */
export function writeFollowedSignals(context: PoolContext): void {
  const { stateDir } = context.settings;
  const signals = loadFollowed(stateDir).flatMap(signalOf);
  const last = loadSignals(stateDir).filter(({ kind }) => Object.values<BoardSignalKind>(KINDS).includes(kind));
  if (JSON.stringify(signals) === JSON.stringify(last)) return;
  setSignals(stateDir, "followed-pulls", signals);
  logListings("followed", last, signals);
}

/** The item of the followed pull request at `url`, as a list of one, or none when its last `look` found nothing to say. PURE. */
function signalOf({ url, look }: FollowedPull): BoardSignal[] {
  if (look === null || look.problem === null) return [];
  const { words, since, act: own = REVIEW_ACT, isWaiting } = look.problem;
  const act = `${own}; or follow_pr(pull: "${url}", stop: true, confirm: true) ends the following`;
  return [{ kind: isWaiting === true ? KINDS.watched : KINDS.acted, key: null, target: url, since, reason: `${pullLabel(url)} at ${look.head.slice(0, 7)} ${words}`, act }];
}
