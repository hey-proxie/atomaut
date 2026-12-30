import type { ReviewerRef } from "../../plugins/contracts/reviewer.types.ts";
import type { Repost } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort,ReviewState } from "../reviewer-port/reviewer-port.ts";
import type { StartAnswer } from "./reviewer-start-attempts.types.ts";

/**
 * What a cycle of attempts at a head's verdict is after: a first review's, or a re-review's, whose head already carries the review it answers (HEY-145). `posted` says whether that verdict is among the reviews, `fileOf` is the verdict file
 * that may be posted for it, `startFresh` starts a new reviewer for it, looking again first, and `handedOver` says another path owns the head now. `since` marks a re-review's repost record as its own.
 */
export type VerdictCycle = Readonly<{
  port: ReviewerPort; url: string; state: ReviewState; since?: number;
  posted: (reviews: ReviewState["reviews"]) => boolean; fileOf: () => Promise<string | null>; handedOver: () => Promise<boolean>;
  startFresh: (how: FreshStart) => Promise<StartAnswer>;
}>;

/** What a caller that knows the reviewer's turn is over asks right before a fresh start, instead of `settled`: whether it is still over (HEY-550). */
export type LastCheck = Readonly<{ isStillEnded?: () => Promise<boolean> }>;

/** What a cycle asks of a fresh start: whether herdr's refusal of it `counts`, a last look of its own (`stillOwed`), and how to tell its reviewer is still over. */
export type FreshStart = LastCheck & Readonly<{ counts: boolean; stillOwed?: () => Promise<boolean> }>;

/** The posted check of a verdict cycle's head: whether a review is posted at it. */
export type PostedCheck = Readonly<{ posted: boolean }>;

/** The record of a repost, which is written with the next repost record. */
export type RepostRecorder = (next: Repost) => void;

/** A verdict cycle whose reviewer wrote no file: the repost, and how it is recorded. */
export type NoFileGivenUpRequest = Readonly<{ cycle: VerdictCycle; repost: Repost; record: RepostRecorder }>;

/** A verdict cycle given up after its file was reposted: the reviewer, the file, the repost, and how it is recorded. */
export type RepostedGivenUpRequest = Readonly<{ cycle: VerdictCycle; ref: ReviewerRef; file: string; repost: Repost; record: RepostRecorder }>;

/** A posted file that was said: the head, its file, the attempts made, and how it is recorded. */
export type PostedFileRequest = Readonly<{ url: string; head: string; file: string; attempts: number; record: RepostRecorder }>;
