// @ts-check
/**
 * An open pull request no ticket holds that a review or a red check has blocked at its head (A11-542): whether it is listed, since when, and in what words. PURE.
 *
 * A scheduled `.acceptance/` sweep's pull request had no ticket. The board's reviewer requested changes on it, and nothing acted or reported: every route to a person (`needs-you`, `pull-red`, `not-merging`) starts
 * from a ticket's run. This reads what the reviewer's sweep already reads of such a pull request, and lists it once it has been blocked at an unchanged head for longer than `needs_attention`'s own limit,
 * {@link STUCK_MINUTES}. A push moves the head, so a review or a red check at an older commit no longer blocks it, and the item clears with no state kept.
 *
 * A RED CHECK OF A PULL REQUEST IN SCOPE DOES NOT WAIT FOR THAT LIMIT (HEY-635): `red-gate.ts` says when it is a person's, and it is then listed at once, under needs you.
 */
import { STUCK_MINUTES } from "../../mcp/attention/stuck-limit.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { Block, HeadReview, Listing, PullFailedAt, TicketlessPull, ViewReview } from "./detect.types.ts";
import type { FailedHandOff } from "./index.types.ts";

const MINUTE_MS = 60_000;

/** How much of the head's commit a reason names. */
const SHORT_HEAD = 7;
/** The review states that take a side on a head: the newest of them at the head is its verdict. */
const VERDICT_STATES: ReadonlySet<string> = new Set(["APPROVED", "CHANGES_REQUESTED"]);
/**
 * The `ticketless-pull` signal for `pull` (its `url`, its review `state` and its `feedback`) at `now`, or null when it is not blocked, or blocked for {@link STUCK_MINUTES} or less with no red check of its own listed (HEY-635). Changes requested and red at the head
 * together are one signal, with both reasons and the earlier `since`; so is the board's stop of its reruns of a cancelled run (A11-618), which is listed once the board stopped more than {@link STUCK_MINUTES} ago. PURE.
 */
export function ticketlessSignal(pull: TicketlessPull, now: number): BoardSignal | null {
  const stopped: Block | null = pull.stop === undefined ? null : { since: pull.stop.at, words: pull.stop.words };
  const ownRed = listedRed(pull, now);
  const red = pull.red === undefined ? redAtHead(pull) : ownRed;
  const blocks = [changesRequested(pull.state), conflictAtHead(pull), red, stopped].filter((block): block is Block => block !== null);
  if (blocks.length === 0) return null;
  const since = Math.min(...blocks.map((block) => block.since));
  if (ownRed === null && now - since <= STUCK_MINUTES * MINUTE_MS) return null;
  return signalOf(pull, { blocks, ownRed, stopped, since });
}

/** The signal of `pull` for the `blocks` that hold it since `since`: under needs you when its own red checks (`ownRed`) are among them, with their act before the others', which name the board's stop (`stopped`). PURE. */
function signalOf(pull: TicketlessPull, { blocks, ownRed, stopped, since }: Listing): BoardSignal {
  const signal = { kind: "ticketless-pull", key: null, reason: `${ticketlessLead(pull.url)}${blocks.map(({ words }) => words).join("; ")}`, since, target: pull.url } as const;
  const others = blocks.filter((block) => block !== ownRed);
  if (ownRed === null) return { ...signal, act: actOf(pull, others, stopped) };
  return { ...signal, lane: "needs-you", act: others.length === 0 ? redAct(pull.url) : `${redAct(pull.url)}; and ${actOf(pull, others, stopped)}` };
}

/**
 * The red checks of a pull request in scope that are a person's now (`red-gate.ts` says why), or null when there are none. PURE.
 * @param pull what was read: its head, its failing checks, and why they are listed
 * @param now the time of an item whose checks the host gives no time for
 */
function listedRed(pull: TicketlessPull, now: number): Block | null {
  const { state, feedback, red } = pull;
  if (feedback === null || typeof red?.why !== "string") return null;
  return { since: feedback.failedAt ?? now, words: `is red at ${state.head.slice(0, SHORT_HEAD)}: ${feedback.failing.join(", ")} (${red.why})` };
}

/** What a person does with a red pull request at `url` that the board's own rerun did not settle. PURE. */
const redAct = (url: string): string => `no board action: a person fixes ${url} and pushes, or calls rerun_checks(pull: "${url}")`;
/** The changes requested by the newest review at `state`'s head that takes a side, or null when that review approves or there is none. PURE. */
function changesRequested(state: ReviewState): Block | null {
  const newest = verdictAtHead(state);
  if (newest?.state !== "CHANGES_REQUESTED") return null;
  const line = reviewLine(state, newest.commit, newest.at);
  const quote = line === null ? "" : `: "${line}"`;
  return { since: newest.at, words: `changes requested by ${newest.author} at ${state.head.slice(0, SHORT_HEAD)}${quote}` };
}

/** The newest review at `state`'s head that takes a side (approves or requests changes), or null when there is none. PURE. */
export function verdictAtHead(state: ReviewState): HeadReview | null {
  const verdicts = state.reviews.filter((review) => review.commit === state.head && VERDICT_STATES.has(review.state));
  let latest: HeadReview | null = null;
  for (const review of verdicts) if (latest === null || review.at >= latest.at) latest = review;
  return latest;
}

/** The first line of the body of the review in `state`'s view that was posted at `at` on `commit`, trimmed, or null when the view carries none. PURE. */
function reviewLine(state: ReviewState, commit: string, at: number): string | null {
  return reviewBody(state, commit, at)?.split("\n", 1)[0]?.trim() ?? null;
}

/** The whole body of the review in `state`'s view that was posted at `at` on `commit`, trimmed, or null when the view carries none or it is empty. PURE. */
export function reviewBody(state: ReviewState, commit: string, at: number): string | null {
  const body = viewReview(state, commit, at)?.body;
  return typeof body === "string" && body.trim() !== "" ? body.trim() : null;
}

/** The review in `state`'s view that was posted at `at` on `commit`, or null when the view carries none. PURE. */
function viewReview(state: ReviewState, commit: string, at: number): ViewReview | null {
  const reviews: unknown = state.view.reviews;
  if (!Array.isArray(reviews)) return null;
  return (reviews as readonly ViewReview[]).find((review) => review.commit?.oid === commit && Date.parse(String(review.submittedAt)) === at) ?? null;
}

/**
 * The conflict of an approved pull request with its base, which lists it only once the board failed to hand it off (`failedHandOff` of the pull request): no other signal covers a conflict before the stall's, and a failed hand-off must name the case. PURE.
 * It reads the pull request's `state`, `feedback` and `failedHandOff`.
 */
function conflictAtHead({ state, feedback, failedHandOff }: TicketlessPull): Block | null {
  const since = failedHandOff?.conflictSince ?? null;
  if (since === null || feedback === null) return null;
  return { since, words: `conflicts with ${feedback.base ?? "its base"} at ${state.head.slice(0, SHORT_HEAD)}, approved` };
}

/** The red checks of the pull request's `feedback` at its `state`'s head, or null when none failed there or `feedback` was not read. PURE. */
function redAtHead({ state, feedback }: TicketlessPull): Block | null {
  if (!isFailedAt(feedback, state.head)) return null;
  return { since: feedback.failedAt, words: `is red at ${state.head.slice(0, SHORT_HEAD)}: ${feedback.failing.join(", ")}` };
}

/** Whether `feedback` was read at `head` and names a check that failed there, with when it did. PURE. */
const isFailedAt = (feedback: PullFeedback | null, head: string): feedback is PullFeedback & Readonly<PullFailedAt> =>
  feedback !== null && feedback.head === head && feedback.failing.length > 0 && feedback.failedAt !== null;

/** The words a signal about the pull request at `url` begins with, so the sweep can find the last one it wrote for it. PURE. */
export const ticketlessLead = (url: string): string => `${pullLabel(url)} (no ticket holds it): `;

/** The words every signal about a pull request of `repository` (`owner/name`) begins with, as {@link pullLabel} names it. PURE. */
export const repositoryLead = (repository: string): string => `${repository} #`;

/** What a person does with a blocked pull request at `url`: the board starts no round for it, since no ticket holds it, and says why it did not hand it off when `failed` is given. PURE. */
const ticketlessAct = (url: string, failed?: FailedHandOff): string => {
  const person = `a person answers the review on ${url} (a wrong verdict: push or reply, and the reviewer looks again), or closes it if a scheduled workflow opens it again; or file a ticket for it so a run takes it`;
  return failed === undefined ? `no board action: ${person}` : `${failed.words}: ${person}`;
};

/** What a person does with the pull request of `pull` that `blocks` hold, the board's stop (`stopped`) among them or not: the stop's act alone, the review's act, or the review's with the stop's after it. PURE. */
function actOf(pull: TicketlessPull, blocks: readonly Block[], stopped: Block | null): string {
  if (stopped === null) return ticketlessAct(pull.url, pull.failedHandOff);
  return blocks.length === 1 ? gateStopAct(pull.url) : `${ticketlessAct(pull.url, pull.failedHandOff)}; and the board stopped rerunning a cancelled run, which a person reruns by hand`;
}

/** What a person does with a pull request at `url` that the board stopped rerunning the cancelled runs of: rerun them by hand, or push. PURE. */
const gateStopAct = (url: string): string =>
  `no board action: a person reruns the cancelled run of the required check on ${url} by hand (one run at a time, once none is in progress; \`gh run rerun <id>\`), or pushes`;
