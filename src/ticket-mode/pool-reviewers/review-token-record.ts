/**
 * Records a review the board sees in the outcome record of the run that holds its pull request: the reviewer's Codex tokens for that review, read from its sessions, and the record appended. A review
 * Claude Code wrote (HEY-397) is recorded unread: its tokens are not counted.
 */
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import { hasReview, recordOutcomeRun, reviewEndOf, reviewTurnsAfter } from "../outcomes/review-end.ts";
import type { SeenReview } from "../outcomes/review-end.types.ts";
import { reviewerTurns } from "../outcomes/reviewer-tokens.ts";
import type { TranscriptRead } from "../outcomes/index.types.ts";
import { appendOutcomeSaying } from "../outcomes/append-record.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import type { UnreadLogOptions } from "./review-token-record.types.ts";

/** The reviews whose sessions are being read, by pool: a look that comes meanwhile does not read them again. */
const recordingReviews = new WeakMap<PoolContext, Set<string>>();

/** The records of reviews under way, of every pool: nothing waits for one but {@link reviewsRecorded}. */
const reviewRecords = new Set<Promise<void>>();

/** Settles once the reviews being recorded now are on their records (HEY-341): for a test, which must not remove a pool's state folder while one is still to be written there. */
export const reviewsRecorded = (): Promise<unknown> => Promise.all(reviewRecords);

/**
 * {@link recordReview}, not waited for: the reviewer's sessions are read from disk, and the look that saw the verdict goes on to close the reviewer meanwhile. One review is read once at a time.
 * @param context the pool
 * @param seen the review the board sees, at its head
 */
export function recordReviewBeside(context: PoolContext, seen: SeenReview): void {
  const busy = recordingReviews.get(context) ?? new Set<string>();
  recordingReviews.set(context, busy);
  const key = `${seen.pr}@${seen.head}@${seen.posted}`;
  if (busy.has(key)) return;
  busy.add(key);
  // eslint-disable-next-line unicorn/prefer-await -- the promise is the one the busy mark is cleared on once it settles, and it is handed on to keepUntilSettled, which is synchronous
  keepUntilSettled(recordReviewSaying(context, seen).finally(() => busy.delete(key)));
}

async function recordReviewSaying(context: PoolContext, seen: SeenReview): Promise<void> {
  try {
    await recordReview(context, seen);
    // eslint-disable-next-line clean-code/ai-no-ceremonial-catch -- a token record that fails is logged for a person, and the review it belongs to stands, so the error is deliberately not rethrown
  } catch (error: unknown) {

    log(`${seen.pr}: the reviewer's tokens for its review at ${seen.head.slice(0, 8)} could not be recorded (${messageOf(error)})`);
  }
}

function keepUntilSettled(recorded: Promise<void>): void {
  // eslint-disable-next-line unicorn/prefer-await -- the promise is the key kept in reviewRecords, so it is chained and stored, not awaited
  const record: Promise<void> = recorded.finally(() => reviewRecords.delete(record));

  reviewRecords.add(record);
}

/**
 * Adds the review the board sees to the outcome record of the run that holds its pull request, with the reviewer's Codex tokens since that pull request's review before it, and appends the
 * record (A11-430). A run with no record yet, or one that holds this review already, is left alone before any session is read, so each look of a reviewed head costs nothing more. The run is read again once the sessions are, since the loop may have ended a round meanwhile.
 * @param context the pool
 * @param seen the review the board sees, at its head
 */
export async function recordReview(context: PoolContext, seen: SeenReview): Promise<void> {
  const held = heldBy(context, seen.pr);
  if (held?.outcomeRun === undefined || hasReview(held.outcomeRun, seen)) return;
  const read = await readTurnsOf(context, held.outcomeRun, seen);
  const entry = context.store.get().entries.find(({ ticket }) => ticket.key === held.ticket.key);
  const ended = entry === undefined ? null : reviewEndOf(entry, seen, { read, now: context.now() });
  if (entry === undefined || ended === null) return;
  update(context, (queue) => recordOutcomeRun(queue, entry.ticket.key, ended.outcomeRun));
  if ("unreadable" in read) logUnread(`${entry.ticket.key}: the reviewer's tokens for its review of ${seen.pr} could not be read: ${read.unreadable}`, read);
  appendOutcomeSaying(context.settings.stateDir, ended.record);
}

/**
 * Logs `words`, why a review's tokens are unknown. With `noTurns` there was none to find (a person's review, another host's), which is no error, so the line states level info (HEY-407); sessions
 * that cannot be read keep the line as it is.
 */
function logUnread(words: string, { noTurns }: UnreadLogOptions): void {
  log(noTurns === true ? levelLine(words, "info") : words);
}

/**
 * The reviewer's sessions for the review `seen` of the run whose outcome record is `run`: its turns since the pull request's review before it, or why they cannot be read (no seat is known for the pull request).
 * @param context the pool
 * @param run the outcome record of the run that holds the pull request
 * @param seen the review the board sees, at its head
 */
async function readTurnsOf(context: PoolContext, run: NonNullable<Entry["outcomeRun"]>, seen: SeenReview): Promise<TranscriptRead> {
  if (isClaudeReview(context, seen)) return { unreadable: "the review ran on Claude Code, whose tokens are not counted" };
  const label = seatOfReview(context, seen);
  if (label === undefined) return { unreadable: `the board holds no reviewer seat for ${seen.pr} at ${seen.head.slice(0, 8)}`, noTurns: true };
  return reviewerTurns({ dir: context.codexSessions, label, after: reviewTurnsAfter(run, seen.pr), now: context.now() });
}

/**
 * Whether the review `seen` says Claude Code wrote it, by the engine line in its body. It is found by its posting time alone, as {@link hasReview} finds a recorded one: its commit can move (HEY-407).
 * @param context the pool
 * @param seen the review the board sees
 */
function isClaudeReview(context: PoolContext, seen: SeenReview): boolean {
  const reviews = context.codeHost?.peekReviewState?.(seen.pr)?.reviews ?? [];
  return reviews.some(({ at, body }) => at === seen.posted && body?.includes("Reviewed by: Claude Code") === true);
}

/**
 * The seat of the reviewer of the `pr` and `head` of a seen review: the one its start kept in `looks`; else the one the `reviewer` plugin names for the pull request, which outlives a retire and a
 * restart (HEY-407); else, for a reviewer that names none, the one `heads` says holds the head.
 */
function seatOfReview({ reviewer, reviewerMemory: { heads, looks } }: PoolContext, { pr, head }: SeenReview): string | undefined {
  return looks.get(`${pr}@${head}`)?.seat ?? reviewer?.seatLabelOf?.(pr) ?? [...heads].find(([, held]) => held === head)?.[0];
}
