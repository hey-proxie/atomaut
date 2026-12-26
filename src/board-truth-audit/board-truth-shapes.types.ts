/**
 * The types of the board-truth audit: the facts it reads, the rows and findings it judges and writes.
 */

/** A row of the board as the audit reads it. */
export type BoardRow = { number: number, title?: string, body?: string, state?: string, stateReason?: string, labels?: (string | { name?: string })[], comments?: RowComment[], subIssuesSummary?: { total: number, completed: number }, createdAt?: string };
/** `mergedAt` is absent when a read omitted it */
export type MergedPr = { number: number, body?: string, mergedAt?: string };
/**
 * `repo` is the tracker's `owner/name`, the repository a qualified `Closes owner/name#n` must name to close one of its rows. `others` is what each keyed tracker answered; absent with one declared tracker.
 * `epicChildrenWhy` is what made `epicChildren` `null`, so the question it leaves unread names its cause.
 */
export type BoardFacts = { now: number, repo?: string, openRows: BoardRow[], closedRows: BoardRow[] | null, mergedPrs: MergedPr[] | null, liveSessions: string[] | null, waitFacts: import("../holds/wait-condition.ts").WaitFacts | null, others?: OtherTracker[],
 // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- production leaves it out (readBoardFacts) or sets it (dayProseFacts); handoff-in-prose-is-flagged.test.ts passes null to cover the unread answer of PROSE_READERS
 proseEvidence?: ProseEvidence | null,
 // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a GitHub read that fails gives null (readRoadmaps, readEpicChildren in board-facts-reading.ts), and the prose-only facts (dayCommentFacts, dayProseFacts) leave both out because they never ask
 roadmaps?: RowRoadmaps | null, epicChildren?: EpicChildren | null, epicChildrenWhy?: string };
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
export type RowComment = { author: { login?: string } | null, body?: string, createdAt?: string, url?: string };
/**
 * the rows filed and the labels added in the last day, by whom and when; `undefined` on `BoardFacts` is a caller that does not ask, `null` is a read that failed
 */
export type ProseEvidence = { rows: { author: string, createdAt: string, text?: string }[], labelEvents: { number: number, label: string, actor: string, createdAt: string }[] };
/** `key` is the tracker's, absent for the first tracker's own rows */
export type Finding = { question: string, number: number, field: string, detail: string, route: string, key?: string };
