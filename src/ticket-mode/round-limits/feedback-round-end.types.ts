/** A pull request the reviewer blocks at its head, as it was read when the round ended. */
export type BlockedPull = Readonly<{
  url: string;
  head: string;
  /** When the reviewer's block at the head was posted. */
  blockedAt: number;
  /** The review's text, or null when the host gave none. */
  review: string | null;
  /** The replies to the block, one that disputes a decision included, since the reviewer judges it first (HEY-277): those the worker's account or a person the org declares posted since it, in this round or before it. */
  replies: number;
  /** Whether the reviewer has something new to look at, or is looking: the description or the ticket's Decisions changed since its last look, or a re-review is under way. */
  isReviewerLookingAgain: boolean;
  /** Whether the head holds a stand-off (A11-290) with a route left to it: that goes to a deciding agent or the worker, and ends with a person of its own. */
  standingOff: boolean;
}>;
