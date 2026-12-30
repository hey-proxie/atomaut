import type { Tracker } from "./claim-runners-and-vocabulary.types.ts";
import type { ReviewSide } from "./held-row/review-dispute-reading.types.ts";

/** The trackers a project declares, as a claim reads them. */
export type TrackerDeclaration = { tracker: readonly Tracker[]; };

/** A claim's row: the key of the tracker it is in (empty for the first) and its number. */
export type ClaimIdentity = { key: string; number: number; };

/** A record that lets a spawned seat take one row for the lane owner it names, while the record is fresh. */
export type LaneStandIn = { seat: string; row: number; owner: string; writtenAt: number };

/** A commit on a pull request: its headline, its date, and the logins of its authors. */
export type PrCommit = { messageHeadline?: string, committedDate?: string, authors?: { login?: string }[] };

/** Contradictory verdicts at one head, which lift the refusal rather than make one. */
export type ReviewDispute = { head: string, approved: ReviewSide, refused: ReviewSide };
