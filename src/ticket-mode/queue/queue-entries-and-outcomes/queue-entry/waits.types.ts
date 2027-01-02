/** Part of a queue entry (`../queue-entry.types.ts`): what a run waits on behind other runs, its review rounds and what was published of it. Types only. */
import type { Competed, Competing } from "../../../competition/board/board.types.ts";
import type { ReviewWait } from "../../../review-waits/review-waits.types.ts";
import type { FindingRounds } from "../../rounds/queue-finding-rounds.types.ts";
import type { WorkingNote } from "../run-outcome.types.ts";

/** The fields of a queue entry for what a run waits on behind other runs, its review rounds and what was published of it. */
export type EntryWaits = Readonly<{
  /** Set on an asked round for a run the board handed back at its cap for a conflict: the conflict lines, which the round merges the base in for. */
  conflict?: string;
  /**
   * Set when a person started the run anyway, past the overlap it was Blocked on (A11-125): the run it overlapped, its first open pull request's number,
   * and the path both touch (null while that run's files are not read yet). The run no longer waits on that overlap, and the board says so for as
   * long as the run is on the board. Kept through a start, a finish and a retry, and carried by a review round.
   */
  overlapOverride?: Readonly<{ holder: string; pull: string | null; path: string | null; at: number }>;
  /** Set on a queued run held by a blocker or by the files of another run: the ticket it waits on and when the board first saw it wait on that one (A11-298). See {@link recordWaits}. */
  waitSince?: Readonly<{ on: string; since: number }>;
  /** Set on a queued run that waits on overlap, or is held by a reservation (A11-556): when the board first saw it wait that way, whichever run it waited on. It is kept while the run keeps waiting, so a change of holder does not restart it. See {@link recordReservations}. */
  overlapSince?: number;
  /** Set on a queued run once it has waited on overlap for `tickets.overlapReserveMinutes` (A11-556): when. From then on it holds a reservation on its files, which holds back the newer queued runs that overlap them (`reservedBy`). */
  reservedSince?: number;
  /** Set beside `overlapSince` (HEY-297): the repository-prefixed paths of its claim the run has waited on in this wait, a list that only grows. Its reservation covers these alone (`reservedBy`). */
  waitedPaths?: readonly string[];
  /** Set beside `overlapSince` while a wait of the run names no file (a repository-wide claim, or a pull request whose files are unread): its reservation then covers its whole claim (HEY-297). */
  waitedUnnamed?: true;
  /** Set on a queued run while two builds of it compete (HEY-641): it holds a slot and is not started. */
  competing?: Competing;
  /** What the run keeps of the competition it had (HEY-641). Carried by a retry. */
  competition?: Competed;
  /** How many rounds the board has started on its own since a person last approved: at most {@link MAX_FEEDBACK_ROUNDS}. */
  rounds?: number;
  /** The rounds the board started on each blocking finding of its reviews since a person last approved or asked (HEY-83, `queue-finding-rounds.ts`). Carried through every round; a person's Approve and Respond to review drop it, as they do `rounds`. */
  findingRounds?: FindingRounds;
  /** Set when the board stopped answering new feedback on its own and handed the run to a person: why. A person's Approve clears it. */
  handedBack?: string;
  /**
   * Set while herdr has refused twice, for the same reason, to start the reviewer of one of the run's pull requests (A11-241): the pull request and herdr's reason. The run reads Needs you for it.
   * Cleared once no pull request of the run is refused twice. Written by `recordReviewerRefusal`.
   */
  reviewerRefused?: string;
  /** Set while an open pull request of the run is approved and green and nothing has merged it for an hour, or adds the repository's first merge flow (A11-291): the note, under the escalation list's access item. The run reads Needs you for it, and is still watched. Written by `recordMergeNote`. */
  mergeNote?: string;
  /** Set once a publish run posted its pull requests: the first message's web address, or null when it gave none, and when. */
  published?: Readonly<{ link: string | null; at: number }>;
  /** Set while a running run's worker last said its background work is still running: see {@link WorkingNote}. Dropped when the run ends. */
  working?: WorkingNote;
  /** The waits the run declared over each pull request's standing review, counted (HEY-495): kept when a fresh agent takes the run, dropped by a round built afresh. */
  reviewWaits?: Readonly<Record<string, ReviewWait>>;
}>;
