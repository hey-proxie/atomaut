import type { recordsOfPull } from "../unacquired-jobs/pull.ts";
import type { FollowedRead } from "./problem.types.ts";
import type { FollowedLook, FollowedProblem } from "./store.types.ts";
import type { Told } from "./queue-removal.types.ts";

/** What was asked of the reviewer at a head: kept in the look. */
export type Asked = Pick<FollowedLook, "asked" | "askedBody" | "refused">;

/** What the look found of a pull request: its reads, what is told of the merge queue, and a review's hold. */
export type FoundOf = Readonly<{ read: FollowedRead; told: Told | undefined; held: string | null }>;

/** How a pull request stands: the problem that waits on a person, and the words of its one line. */
export type StandingResult = Readonly<{ problem: FollowedProblem | null; words: string | null }>;

/** The input of the spent runs' check: the problem, the records of the pull request and its head. */
export type SpentInput = Readonly<{ problem: FollowedProblem | null; records: ReturnType<typeof recordsOfPull>; head: string }>;

/** A head and the digest of a body a re-review is asked for. */
export type AskedBody = Readonly<{ head: string; body: string }>;

/** The ask for a review: its head, what was asked before, and the body of a re-review when there is one. */
export type ReviewAsk = Readonly<{ head: string; before: Asked; body?: string }>;

/** A refused start: the pull request, its head and body, what was asked before, and the body a re-review was asked for, if any. */
export type RefusalInput = Readonly<{ url: string; head: string; before: Asked; body: string | undefined }>;

/** The body digest a held head is asked again for, when it was held for its paperwork. */
export type HeldBody = Readonly<{ body?: string }>;

/** The ask made to the reviewer: its head, and whether it restarts a review of a changed body. */
export type SayingAsk = Readonly<{ head: string; restart: boolean }>;

/** The head and the words of a problem, the key its start is kept under. */
export type SinceKey = Readonly<{ head: string; words: string }>;
