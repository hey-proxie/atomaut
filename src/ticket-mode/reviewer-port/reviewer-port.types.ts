import type { Review } from "../../plugins/contracts/code-host/review.types.ts";
import type { ReviewWord } from "../board-view/pull-reviews/pull-review-state.types.ts";

/** `git remote get-url origin` in the clone at `path`: its exit status, null when it did not start or was cut off, and what it printed. It never rejects. */
export type OriginRun = (path: string) => Promise<Readonly<{ status: number | null; stdout: string }>>;

/** The `origin` URL of the clone at a path, or undefined when it has none or is not a clone. */
export type OriginReader = (path: string) => string | undefined;

/** A clock, in epoch ms. */
export type Clock = () => number;

/** A word of the reviewer's review and the head it is on. */
export type HeadWord = Readonly<{ head: string; word: ReviewWord }>;

/** A word of the reviewer's review, with the head it is on and when the review was posted. */
export type ReviewWordEntry = Readonly<{ head: string; word: ReviewWord; at: number }>;

/** Whether a review is one to take. */
export type ReviewKeep = (review: Review) => boolean;

/** The input of a review helper: the account, and the state the review is in. */
export type ReviewInput = { login: string; state: string };

/** A commit status as GitHub keeps it on a head: its id, its context, when it was written, and its description. */
export type CommitStatus = { id: number; context: string; created_at: string; description: string };

/** A pull request a test holds on the fake code host: its head, reviews, author, checks, state and commit statuses. */
export type PullFixture = { head: string; reviews?: unknown[]; outside?: boolean; checks?: unknown[]; state?: string; statuses?: CommitStatus[] };

/** A review as the code host lists it: its author, state, commit and when it was submitted. */
export type ReviewedEntry = { author: { login: string }; state: string; commit: { oid: string }; submittedAt: string };

/** A check's conclusion, or null while it runs. */
export type CheckResult = { conclusion: string | null };

/** A review as a test states it: its state, commit, time (epoch ms) and author, the reviewer when none is named. */
export type ReviewStub = { state: string; commit: string; at: number; author?: string };

/** A check run as a test states it: its name, conclusion, run id and the minute it started. */
export type CheckRunStub = { name: string; conclusion: string | null; runId: number; minute: number };

/** The account of this host's reviewer, as the host's App declaration or a test takes it. */
export type ReviewerAccount = { login: string };

/** The account the workers' App writes as on this host: null on a host whose workers are user accounts. */
export type WorkersAccount = { login: string | null };
