import type { Review } from "../../plugins/contracts/code-host/review.types.ts";
import type { ReviewerReply } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import type { AnsweredBy, ReviewedHead, StartAnswer } from "./reviewer-start-attempts.types.ts";

/** How a re-review of a run's head stands to the round cap: whether the run may be asked, whether a spent cap stops it, and what the run keeps of a started one (HEY-100). */
export type Allowance = Readonly<{ admits: (entry: Entry) => boolean; stopsAt: (entry: Entry) => boolean; record: (queue: Queue, key: string, event: Readonly<{ now: number; answered: string }>) => Queue }>;

/** What a review's answer is said as in words: what the review was, and how it was answered. */
export type AnswerWords = { how: string; what: string };

/** A pull request at a head, with the pool and the reviewer that reviews it. */
export type ReviewerAtHead = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState }>;

/** An answer made in one round, which the round waits on. */
export type RoundAnswer<T> = () => Promise<T>;

/** The review that answered, the standing block, and the look of the head it answers. */
export type ReviewAnswerState = Readonly<{ look: Look | undefined; block: Review | null; answered: Review }>;

/** A re-review that is started for an answered review: the head, the run that holds it, the allowance it has, and what answered it. */
export type AnsweredStart = Readonly<{ on: ReviewedHead; held: Entry | undefined; allowance: Allowance; answeredBy: AnsweredBy; replies: readonly ReviewerReply[]; owed: boolean; block: Review | null }>;

/** The replies to a pull request, and what answered its review beside them. */
export type RepliesAndAnswers = Readonly<{ replies: readonly ReviewerReply[]; answeredBy: AnsweredBy }>;

/** The block and the review a re-review answers, when there are them. */
export type ReviewsToAnswer = Readonly<{ block: Review | null; answered: Review | null }>;

/** A re-review that was started, with the run that holds it, its allowance, the answer it answers and what the start answered. */
export type RereviewRecord = Readonly<{ held: Entry | undefined; allowance: Allowance; answer: AnswerWords; started: StartAnswer }>;

/** The review an answer is judged against: the review, the look of its head, the standing block, and the session's answers since when. */
export type AnswerAgainst = Readonly<{ answered: Review; look: Look | undefined; block: Review | null; sessionSince?: number }>;

/** The review an edit is judged against: the review and the look of its head. */
export type EditAgainst = Readonly<{ answered: Review; look: Look | undefined }>;

/** A query for a pull request's replies since a time, through the pool. */
export type RepliesAfterQuery = Readonly<{ ctx: PoolContext; url: string; key: string; since: number }>;

/** A query about a pull request's replies, through the pool, by its key. */
export type ReplyQuery = Readonly<{ ctx: PoolContext; url: string; key: string }>;

/** A query that asks whether a head of a pull request may be re-reviewed, with its look. */
export type RereviewQuery = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; look: Look | undefined }>;

/** A look made at a head, which is told whether it waited for the look before it. */
export type LookMaker<T> = (didWait: boolean) => Promise<T>;
