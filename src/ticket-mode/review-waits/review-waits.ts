/**
 * Whether a run's declared wait holds off the limit on a review that asks for changes (HEY-495): an idle run that waits, until a time it gave, on something other
 * than the review is not idle on the review. PURE.
 */
// @ts-check
import { pullLabel } from "../board-view/pull-label.ts";
import { isSamePull } from "../board-view/pull-url.ts";
import { utcClock } from "../pool-resume/resume-prompt.ts";
import type { Wait } from "../wait-on/index.types.ts";
import { WAIT_ITEM_SEPARATOR, waitLabel } from "../wait-on/wait-types.ts";
import type { Counted, CountedWait, DeclaredNote, DeclaredWait, ReviewWait } from "./review-waits.types.ts";

/** How long a worker has to start after its wait is over, before the run is judged idle on the review. */
const WAKE_GRACE_MS = 5 * 60_000;

/** How many times a run may move the end of its wait later, for one review, without a push or a reply. */
const MAX_MOVES = 3;

/** What a free-text wait may open with before its subject: "waiting for", "on", an article, a word such as "new" or "second", and "PR" before its number. */
const OPENING = /^(?:(?:waiting|waits?|awaiting)\b[\s:]*)?(?:(?:for|on|to be)\s+)?(?:(?:the|a|an|its|this|that|new|next|another|second|fresh|code|maintainer|(?:pr|pull request)(?=\s+(?:#|https?:|[\w.-]+[/#])))\s+)*/i;

/** A subject that is the review itself: the review, the reviewer, an approval, the merge, or the pull request that waits for one of them. */
const REVIEW_SUBJECT = /^(?:(?:re-?)?review(?:s|ed|er|ers)?|approv(?:al|als|e|ed|ing)|merg(?:e|ed|ing)|(?:pr|pull request) to (?:be )?(?:merge|approve|review|re-?review)(?:d|ed)?)(?![\w-])/i;

/**
 * The wait of `note` that holds off the limit at `now`, or null: it gives an `until`, names something other than the review, and is not over. A wait is over at
 * its `until`, or when the board woke the worker if that was sooner, and {@link WAKE_GRACE_MS} is allowed after it.
 * @param note the run's working note
 * @param blocked the pull requests that now have a review asking for changes
 * @param now the time now, in milliseconds
 */
export function declaredWait(note: DeclaredNote, blocked: readonly string[], now: number): DeclaredWait | null {
  const { until, woke, waits, waitingOn } = note;
  if (until === undefined || now >= Math.min(until, woke?.at ?? until) + WAKE_GRACE_MS) return null;
  const names = waits === undefined ? textNamed(waitingOn, blocked) : waitsNamed(waits, blocked);
  return names === null ? null : { until, names };
}

/**
 * The declared events in words, or null when each of them is the review itself: a wait on a pull request that is blocked.
 * @param waits the declared events
 * @param blocked the blocked pull requests
 */
function waitsNamed(waits: readonly Wait[], blocked: readonly string[]): string | null {
  const isTheReview = (wait: Wait): boolean => wait.kind === "pullRequest" && blocked.some((url) => isSamePull(url, wait.url));
  return waits.every(isTheReview) ? null : waits.map(waitLabel).join(WAIT_ITEM_SEPARATOR);
}

/**
 * The free text `waitingOn`, or null when there is none or its subject is the review or a blocked pull request. A mention further on does not count: work the
 * review asked for names the review too.
 * @param waitingOn what the worker wrote it waits on
 * @param blocked the blocked pull requests
 */
function textNamed(waitingOn: string | undefined, blocked: readonly string[]): string | null {
  const subject = waitingOn?.trim().replace(OPENING, "") ?? "";
  if (subject === "" || REVIEW_SUBJECT.test(subject) || blocked.some((url) => isSubject(subject, url))) return null;
  return waitingOn ?? null;
}

/**
 * Whether `subject` opens with the pull request `url`: its address, `#389`, `repo#389` or `owner/repo#389`.
 * @param subject the text from its subject on
 * @param url the pull request
 */
function isSubject(subject: string, url: string): boolean {
  const label = pullLabel(url);
  const short = label.slice(label.indexOf("/") + 1);
  const names = [url, label, label.replace(" #", "#"), short, short.replace(" #", "#"), label.slice(label.lastIndexOf("#"))];
  return names.some((name) => subject.toLowerCase().startsWith(name.toLowerCase()) && !/^\d/.test(subject.slice(name.length)));
}

/**
 * Count one wait against what was recorded for its pull request. A first wait, or one on a new head, starts the count; a later `until` is a move, and only
 * {@link MAX_MOVES} are allowed; the same or an earlier one is not.
 * @param recorded what was recorded before, if anything
 * @param wait the head and the end of the wait declared now
 * @param now the time now, in milliseconds
 */
export function countWait(recorded: ReviewWait | undefined, wait: CountedWait, now: number): Counted {
  if (recorded?.head !== wait.head) return { allowed: true, record: restartedCount(wait, now) };
  if (wait.until <= recorded.until) return { allowed: true, record: recorded };
  if (recorded.moves >= MAX_MOVES) return { allowed: false, record: recorded };
  return { allowed: true, record: { ...recorded, until: wait.until, moves: recorded.moves + 1 } };
}

/**
 * A count that starts from `wait`: no move yet.
 * @param wait the head and the end of the wait
 * @param wait.head the head the review stands on
 * @param wait.until when the wait ends
 * @param now the time now, in milliseconds
 */
export const restartedCount = ({ head, until }: CountedWait, now: number): ReviewWait => ({ head, until, moves: 0, since: now });

/**
 * What the standing review's reason adds once a run has used its moves.
 * @param wait the wait that was refused
 * @param wait.names what it waits for
 * @param wait.until when it ends
 */
export const movesSpent = ({ names, until }: DeclaredWait): string =>
  `; it has moved the end of its wait on ${MAX_MOVES} times for this review without a push or a reply, the most a run may, and now waits for ${names} until ${utcClock(until)}`;
