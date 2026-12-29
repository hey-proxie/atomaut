import type { ReviewBodyLine, ReviewBrief, ReviewerRef, ReviewerReply } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";

/**
 * What a start of a reviewer answered: the refusal that started none (null when there is none), the expired claim it took over (null when it took none), and why the head's claim could not be written
 * (A11-172; absent when it could): with a refusal the claim is why nothing started, and without one the reviewer started with no claim, because no other instance is seen.
 */
export type StartAnswer = Readonly<{ refusal: string | null; tookOver: string | null; unclaimed?: string; skipped?: NoRestart; label?: string }>;

/**
 * Why a fresh reviewer was not started after all (A11-519), read again right before the start: its reviewer is `working` again, the pull request could not be read afresh (`unread`), its head `moved`, a review at the head
 * was `posted` meanwhile, or, for a caller that asks, the reviewer's verdict `file` is there now. Nothing is owed a fresh reviewer in any of them, now. `review-blocked` is a head whose reviewer said it can give no verdict (HEY-275): only a restart asked for, or a new commit, starts another. `fit` is the one refusal of any start, not only a fresh one: the host has no room for a reviewer now (HEY-143), and a later look asks again.
 */
export type NoRestart = "working" | "unread" | "moved" | "posted" | "file" | "fit" | "review-blocked" | "paperwork";

/** How a start is recorded: the set that holds its `url@head` before the start, the key `reviewerDropped` keeps it under when it is un-recorded, what it is called in a log line, the pull request body it starts with (its look, A11-235), and whether a refusal of herdr's is counted toward asking a person: the sweep that only starts first reviews early (A11-306) does not count, so the count stays the one per full sweep it was (A11-241). */
export type StartKind = Readonly<{ recorded: Set<string>; droppedKey: (key: string) => string; says: string; brief: ReviewBrief; adopts: boolean; body: string; counts: boolean; restarts?: true; standsIn?: true }>;

/** What has answered a review beside the pull request's replies: the lines of the description, of the ticket's Decisions and of the plan's that changed, and what the person's session answered. */
export type AnsweredBy = Readonly<{ changed: readonly ReviewBodyLine[]; decided: readonly ReviewBodyLine[]; amended: readonly ReviewBodyLine[]; session: readonly ReviewerReply[] }>;

/**
 * One pull request at its head, in the pool that reviews it. `replaces` is set for a start that stands in for a reviewer just retired: one the host has no room for is kept as owed (HEY-143), since nothing else would ask for it again. `fresh` is set
 * for the fresh re-review of a verdict's cycle (HEY-145): the cycle asks again for one the host has no room for, and `counts` says whether herdr's refusal of it counts. `standsIn` is set for a re-review briefed as the one before it was,
 * which keeps that one's look.
 */
export type ReviewedHead = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; replaces?: true; fresh?: Readonly<{ counts: boolean }>; standsIn?: true }>;

/** What answered a review, as a re-review's brief carries it: {@link AnsweredBy}, the pull request's replies, and whether the review was a request for a decision. */
export type Answers = AnsweredBy & Readonly<{ replies: readonly ReviewerReply[]; askedDecision: boolean }>;

/** What a fresh start looks again at: whether the verdict it is for is `posted` among the reviews there, the caller's own last look (`stillOwed`), its own word that the reviewer's turn is still over (`isStillEnded`, HEY-550), and whether the reviewer it replaces is `stuck` on a dialog. */
export type FreshLook = Readonly<{ posted: (reviews: ReviewState["reviews"]) => boolean; stillOwed?: () => Promise<boolean>; isStillEnded?: () => Promise<boolean>; stuck?: true }>;

/** What a start of the head of `state` of `url` is made with: the pool, the reviewer port, and what the start is (`kind`). */
export type StartWithRequest = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; kind: StartKind }>;

/** What the port answered a start, or null when it started none. */
export type PortStart = Awaited<ReturnType<ReviewerPort["start"]>> | null;

/** The `unclaimed` reason of a start, when its claim could not be made, and nothing otherwise. */
export type UnclaimedPart = { unclaimed?: string };

/** The reviewer start made again: its pool, its port, the pull request and head, whether it counts, and what keeps or answers it. */
export type StartAgainRequest = Readonly<{ ctx: PoolContext; port: ReviewerPort; url: string; state: ReviewState; counts: boolean; stillOwed?: () => Promise<boolean>; isStillEnded?: () => Promise<boolean>; stuck?: true; answers?: Answers; rereview?: ReviewBrief["rereview"] }>;

/** A start of a reviewer, which is made once the head has been looked at again. */
export type StartAction = () => Promise<StartAnswer>;

/** The head a fresh start looks again at: its reviewer's ref, whether the verdict is posted, and whether the reviewer is stuck on a dialog. */
export type NoRestartQuery = Readonly<{ ref: ReviewerRef; posted: FreshLook["posted"]; isStillEnded?: () => Promise<boolean>; stuck?: true }>;

/** What a start for the head of `url` answered, as the start is recorded: the port's answer for it, and what the look before it recorded. */
export type StartAnswerRequest = Readonly<{ url: string; head: string; kind: StartKind; started: PortStart; recordedBefore: boolean; earlierLook: Look | undefined }>;

/** The start of a head that is recorded: the head, how it is started, and whether it was adopted, not started here. */
export type RecordStartRequest = Readonly<{ url: string; head: string; kind: StartKind; adopted: boolean }>;

/** Whether a head was recorded before its start, and the look that was kept before it. */
export type RecordedStart = Readonly<{ recordedBefore: boolean; earlierLook: Look | undefined }>;

/** The seat a start was made in, with the refusal of its claim, if it had one. */
export type StartedSeat = Readonly<{ label: string; tookOver?: string; unclaimed?: string }>;

/** A start that was not refused: the head it is for, the seat it took, and how it was started. */
export type CleanStartRequest = Readonly<{ url: string; head: string; started: StartedSeat; kind: StartKind }>;

/** The key a start is counted under, the seat it is kept in, and whether it is a restart. */
export type KeptStart = Readonly<{ key: string; seat: string; restart: boolean }>;

/** A start the port refused: its refusal, and the claim it could not make, if any. */
export type RefusedStart = Readonly<{ refusal: string; unclaimed?: string }>;

/** A start that was refused: the head it is for, how it was started, what the port refused it with, and what the look before it recorded. */
export type RefusedStartRequest = Readonly<{ url: string; head: string; kind: StartKind; started: RefusedStart; recordedBefore: boolean; earlierLook: Look | undefined }>;

/** Why the next try of a start is or is not waiting for a claim, and whether it is a restart. */
export type NextTry = Readonly<{ unclaimed?: string; restarts?: true }>;

/** A pull request at a head, and the key its green gap is kept under. */
export type GreenGapRequest = Readonly<{ url: string; head: string; key: string }>;

/** A start that ends what the reviewer it replaces left running: the pool, the reviewer port, the pull request, the head and the brief. */
export type EndingStart = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; head: string; brief: ReviewBrief }>;
