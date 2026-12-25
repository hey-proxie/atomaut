/**
 * The shapes of the board-truth audit: the facts it reads, the rows and findings it judges and writes, the names of its questions, and the windows that say when a row is judged.
 */



export const QUESTIONS = Object.freeze({
  EPIC_DONE: "epic-all-closed",
  CLOSER_MERGED: "closing-pr-merged",
  NO_CLAIMANT: "no-live-claimant",
  WAIT_TRUE: "wait-already-true",
  STATE_LABEL: "state-label",
  DUPLICATE: "duplicate-or-superseded",
  PARKED_BARE: "parked-without-condition",
  ROADMAP: "roadmap-value",
});

/**
 * It is kept out of `QUESTIONS` so a caller that does not read the children is not asked it: an `epicChildren` of `undefined` is that caller, and `null` is a read that failed.
 */
export const CHILD_QUESTIONS = Object.freeze({
  OUTCOME_CLOSED: "outcome-closed-by-non-build-row",
});

/**
 * A handoff written as a sentence moves nobody, so it is a finding unless its author filed a row or labelled `answer:<session>` within the grace.
 * These are kept out of `QUESTIONS` so a caller that does not hand in `proseEvidence` is not asked.
 */
export const PROSE_QUESTIONS = Object.freeze({
  HANDOFF: "handoff-in-prose",
  READING_FIELD: "reading-without-defect-row",
});

/**
 * A row its closing PR merged less than this ago is MERGING, not disagreeing: GitHub closes the row a second or so after the merge, so a tick that read in that gap would flag a merge already made.
 * Five minutes is longer than that gap and shorter than a tick pair, so a row a merge really failed to close is found by the second tick.
 */
export const MERGE_GRACE_MS = 5 * 60 * 1000;

export const NO_CODE_LEFT_LABEL = "no-code-left";

/** A claim record newer than this keeps a row claimed: the claim-stall's untold-release bound (4 h), pinned equal by the test. */
export const CLAIM_FRESH_MS = 240 * 60 * 1000;
/** Title words in common, over all words, at or above which two rows are the same row. */
export const DUPLICATE_SIMILARITY = 0.8;

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The time an author has to turn a handoff sentence into a row or an `answer:` label; a comment younger than this is not judged yet. */
export const HANDOFF_GRACE_MS = 15 * 60 * 1000;

export type BoardRow = { number: number, title?: string, body?: string, state?: string, stateReason?: string, labels?: (string | { name?: string })[], comments?: RowComment[], subIssuesSummary?: { total: number, completed: number } | null, createdAt?: string };
/** `mergedAt` is absent when a read omitted it */
export type MergedPr = { number: number, body?: string, mergedAt?: string | null };
/**
 * `repo` is the tracker's `owner/name`, the repository a qualified `Closes owner/name#n` must name to close one of its rows. `others` is what each keyed tracker answered; absent with one declared tracker.
 * `epicChildrenWhy` is what made `epicChildren` `null`, so the question it leaves unread names its cause.
 */
export type BoardFacts = { now: number, repo?: string, openRows: BoardRow[], closedRows: BoardRow[] | null, mergedPrs: MergedPr[] | null, liveSessions: string[] | null, waitFacts: import("../holds/wait-condition.types.ts").WaitFacts | null, others?: OtherTracker[], proseEvidence?: ProseEvidence | null, roadmaps?: RowRoadmaps | null, epicChildren?: EpicChildren | null, epicChildrenWhy?: string };
/**
 * The closed children of each open epic whose children are all closed, `byEpic` by the epic's number, each with its body. `rulings` is the login that posted each
 * `Chairman-ruling:` URL a non-build child carries, `null` for a URL that is not a comment's own, so a ruling that cannot be verified does not count.
 */
export type EpicChildren = { byEpic: Record<number, BoardRow[]>, rulings: Record<string, string | null> };
/**
 * One row's `Roadmap` value on one Project it is boarded to. `project` is `owner/number`, so two Projects' values are never mixed: the field is the Project's, and a row
 * boarded to two carries two. `value` is `null` for an item with the field unset.
 */
export type RoadmapItem = { project: string, value: string | null };
/** A row's `Roadmap` items and its parent's, read as far as two levels up (the backfill's depth). `ref` is `owner/name#n`, so a parent in another repository is named whole. */
export type RoadmapNode = { ref: string, items: RoadmapItem[], parent: RoadmapNode | null };
/** by row number; `undefined` on `BoardFacts` is a caller that does not ask, `null` is a read that failed (UNREAD), and a row with no entry was not read */
export type RowRoadmaps = Record<number, RoadmapNode>;
/**
 * `codeRepo` is the code repository of the same key, where the pull requests that close this tracker's rows are
 */
export type DeclaredTracker = { key: string, repo: string, codeRepo?: string };
/** `facts` is `null` when its open rows could not be read, and `why` says what the read said */
export type OtherTracker = { key: string, repo: string, facts: BoardFacts | null, why?: string };
export type RowComment = { author?: { login?: string } | null, body?: string, createdAt?: string, url?: string };
/**
 * the rows filed and the labels added in the last day, by whom and when; `undefined` on `BoardFacts` is a caller that does not ask, `null` is a read that failed
 */
export type ProseEvidence = { rows: { author: string, createdAt: string, text?: string }[], labelEvents: { number: number, label: string, actor: string, createdAt: string }[] };
/** `key` is the tracker's, absent for the first tracker's own rows */
export type Finding = { question: string, number: number, field: string, detail: string, route: string, key?: string };
