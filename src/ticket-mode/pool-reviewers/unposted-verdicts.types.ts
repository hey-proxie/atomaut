import type { ReviewBrief, ReviewerRef } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import type { Repost } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { StartAnswer } from "./reviewer-start-attempts.types.ts";

/**
 * What a cycle of attempts at a head's verdict is after: a first review's, or a re-review's, whose head already carries the review it answers (HEY-145). `posted` says whether that verdict is among the reviews, `fileOf` is the verdict file
 * that may be posted for it, `brief` is what a prompt says, `startFresh` starts a new reviewer for it, looking again first, and `handedOver` says another path owns the head now. `since` marks a re-review's repost record as its own.
 */
export type VerdictCycle = Readonly<{
  port: ReviewerPort; url: string; state: ReviewState; since?: number;
  posted: (reviews: ReviewState["reviews"]) => boolean; fileOf: () => Promise<string | null>; brief: () => Promise<ReviewBrief>; handedOver: () => Promise<boolean>;
  startFresh: (how: FreshStart) => Promise<StartAnswer>;
}>;

/** What a cycle asks of a fresh start: whether herdr's refusal of it `counts`, and a last look of its own (`stillOwed`). */
export type FreshStart = Readonly<{ counts: boolean; stillOwed?: () => Promise<boolean> }>;

/** The posted check of a verdict cycle's head: whether a review is posted at it. */
export type PostedCheck = Readonly<{ posted: boolean }>;

/** A retry of a verdict that is scheduled for a head: its key, the reason it waits, and how long it waits. */
export type VerdictRetryRequest = Readonly<{ url: string; key: string; reason: string; wait?: number }>;

/** A verdict retry that waits until a time, and why it waits. */
export type RetryAtPart = Readonly<{ reason: string; retryAt: number }>;

/** The record of a repost, which is written with the next repost record. */
export type RepostRecorder = (next: Repost) => void;

/** A retry of a verdict restored from its record: the key, the repost it had before, and the line of the record. */
export type RestoreRetryRequest = Readonly<{ ctx: PoolContext; key: string; before: Repost | undefined; line: string }>;

/** A verdict cycle whose file is given up when no file is written: the reviewer, the repost, and how it is recorded. */
export type NoFileGivenUpRequest = Readonly<{ cycle: VerdictCycle; ref: ReviewerRef; repost: Repost; record: RepostRecorder }>;

/** A verdict cycle given up after its prompt: the repost, and how it is recorded. */
export type AfterPromptGivenUpRequest = Readonly<{ cycle: VerdictCycle; repost: Repost; record: RepostRecorder }>;

/** A verdict cycle given up after its file was reposted: the reviewer, the file, the repost, and how it is recorded. */
export type RepostedGivenUpRequest = Readonly<{ cycle: VerdictCycle; ref: ReviewerRef; file: string; repost: Repost; record: RepostRecorder }>;

/** A posted file that was said: the head, its file, the attempts made, and how it is recorded. */
export type PostedFileRequest = Readonly<{ url: string; head: string; file: string; attempts: number; record: RepostRecorder }>;
