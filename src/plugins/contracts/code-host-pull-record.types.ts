import type { RecordQueueRemoval } from "./code-host-unqueued.types.ts";

import type { ReviewDecision } from "./code-host.ts";
import type { HoldEvent } from "./code-host-rows.ts";

/** Whether the host can merge the pull request into its base as it stands: `unknown` while the host is still working it out. */
export type PullMergeable = "mergeable" | "conflicting" | "unknown";

/**
 * Where the pull request stands for a merge: `mergeable`, the host's own merge state as it words it (GitHub's `mergeStateStatus`, such as `BLOCKED`, `BEHIND` or `CLEAN`, or null when it gives none), the review decision, whether auto-merge is on
 * (`armed`) and whether it is in the merge queue now (`queued`).
 */
export type PullMergeState = Readonly<{ mergeable: PullMergeable; mergeState: string | null; reviewDecision: ReviewDecision; armed: boolean; queued: boolean; /** Its place in the merge queue (contract 5.1): 1 is next, and null when it is not queued. */ queuePosition: number | null }>;

/** One review: who, its state as the host words it (`APPROVED`, `CHANGES_REQUESTED`, `COMMENTED`, `DISMISSED`), when (ISO), the commit it was left on (null when the host names none), its text and its address. */
export type PullRecordReview = Readonly<{ author: string; state: string; at: string; commit: string | null; body: string; url: string }>;

/** One inline comment: who, the file and line it is on (null when the line is gone from the diff), when (ISO), its text, its address, and whether its thread is resolved. */
export type PullRecordComment = Readonly<{ author: string; path: string; line: number | null; at: string; body: string; url: string; resolved: boolean }>;

/** One check on the head commit, newest per name: its name, its status and conclusion as the host words them, whether the base requires it, and the address of its run's page (null for none). */
export type PullRecordCheck = Readonly<{ name: string; status: string; conclusion: string | null; required: boolean; detailsUrl: string | null }>;

/** Another open pull request of the same repository that changes some of the same files: its address, number, title, branch, and the files both change. */
export type OverlappingPull = Readonly<{ url: string; number: number; title: string; branch: string; sharedFiles: readonly string[] }>;

/**
 * The pull request at `url`, read in full (contract 4.4): what a person reads before acting on it. `files` is every file it changes when `filesComplete`, else the part the host listed. `overlapping` are the open pull requests of the
 * same repository that change at least one of the same files, newest first (highest number first), at most {@link MAX_OVERLAPPING}; `overlapComplete` is false when the host read the repository's open list in part, so an overlap may be
 * missing from it. Reviews and inline comments are oldest first.
 */
export type PullRecord = Readonly<{
  url: string; repository: string; number: number; title: string; body: string; author: string;
  state: "open" | "merged" | "closed"; draft: boolean; base: string; branch: string; head: string;
  merge: PullMergeState;
  reviews: readonly PullRecordReview[];
  inlineComments: readonly PullRecordComment[];
  checks: readonly PullRecordCheck[];
  files: readonly string[]; filesComplete: boolean;
  overlapping: readonly OverlappingPull[]; overlapComplete: boolean;
  /** The names of the pull request's labels (contract 4.6, OPTIONAL): absent from a plugin of 4.5, which reports none, and when the host listed them in part, so a reader that needs them (`arm`'s hold check) cannot rule a `hold:` label out. */
  labels?: readonly string[];
  /** The events of the timeline a person's hold is read from (contract 4.15, OPTIONAL), oldest first: absent from a plugin of 4.14, and when the host did not give them, so an absent list is never "nobody holds it". */
  holdEvents?: readonly HoldEvent[];
  /** The last time the merge queue removed it other than by merging it (contract 5.6, OPTIONAL): null when it never did, absent when the host does not say. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's timeline read: null when the events listed hold no removal (plugins/github/pulls/pull-record.ts:191), and left out when the events are not listed (pull-record.ts:189)
  queueRemoval?: RecordQueueRemoval | null;
  /** When the head arrived, for an approved pull request outside the merge queue whose head has no check run at all (contract 5.6, OPTIONAL); absent otherwise. */
  uncheckedSince?: string;
}>;
