// @ts-check

import { type Entry, type Queue, replace } from "../queue/queue-entries-and-outcomes.ts";
import { type OutcomeRecord, outcomeRecordOf, type OutcomeReview, type OutcomeRun } from "./outcome-record.ts";
import { outcomeSubjectOf } from "./round-end.ts";
import { roundTokens, type TranscriptRead } from "./round-tokens.ts";

/** The review the board saw: the pull request and head, its verdict and when GitHub says it was posted. */
export type SeenReview = Readonly<{ pr: string; head: string; verdict: string; posted: number }>;

/**
 * Whether `run` already holds the review `seen` names: the same pull request, head and posting time. PURE.
 * @param run the run whose reviews are searched
 * @param seen the review the board saw
 * @param seen.pr the pull request it is on
 * @param seen.head the head commit it was made on
 * @param seen.posted when GitHub says it was posted
 */
export const holdsReview = (run: OutcomeRun, { pr, head, posted }: SeenReview): boolean =>
  (run.reviews ?? []).some((review) => review.pr === pr && review.head === head && review.posted === posted);

/**
 * Where the reviewer's turns for the next review of `pr` begin: when the run's latest review of it was recorded, else when the run began. PURE.
 * @param run the run whose reviews are searched
 * @param pr the pull request the next review is of
 */
export const reviewTurnsAfter = (run: OutcomeRun, pr: string): number => (run.reviews ?? []).filter((review) => review.pr === pr).at(-1)?.at ?? run.since;

/**
 * `entry`'s run with the review `seen` added, and its outcome record as it stands after it, or null when the run has no record yet (no round of it has ended) or holds this review already.
 * The review's tokens are the reviewer's turns `read` holds after {@link reviewTurnsAfter}. PURE.
 * A run's record is written as each of its rounds ends, and a reviewer often reviews after the last one, so the review is added when the board sees its verdict.
 * Counted from the run as it is now, not as it was when the sessions were read: a review of the same pull request recorded meanwhile owns the turns before it.
 * The run's whole record is appended again with the review, and the latest line is the record.
 * @param entry the queue entry of the run
 * @param seen the review the board saw
 * @param recording the reviewer's transcript as it was read, and the time the review is recorded
 * @param recording.read the reviewer's transcript as it was read, or why it could not be
 * @param recording.now the time the review is recorded
 */
export function reviewEndOf(entry: Entry, seen: SeenReview, recording: { read: TranscriptRead; now: number }): Readonly<{ outcomeRun: OutcomeRun; record: OutcomeRecord }> | null {
  const { read, now } = recording;
  const run = entry.outcomeRun;
  if (run === undefined || holdsReview(run, seen)) return null;
  const spent = "turns" in read ? { tokens: roundTokens(read.turns, reviewTurnsAfter(run, seen.pr)) } : { unread: read.unreadable };
  const review: OutcomeReview = { ...seen, at: now, ...spent };
  const outcomeRun: OutcomeRun = { ...run, reviews: [...(run.reviews ?? []), review] };
  return { outcomeRun, record: outcomeRecordOf(outcomeSubjectOf(entry), outcomeRun) };
}

/**
 * `queue` with `key`'s run as its outcome record now stands: a review of its pull request was added after its round ended. PURE.
 * @param queue the queue holding the run
 * @param key the ticket key of the run
 * @param outcomeRun the run as its outcome record now stands
 */
export const recordOutcomeRun = (queue: Queue, key: string, outcomeRun: OutcomeRun): Queue => replace(queue, key, (entry) => ({ ...entry, outcomeRun }));
