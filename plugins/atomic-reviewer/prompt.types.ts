import type { ReviewBodyLine, ReviewClosing, ReviewerReply, ReviewStep } from "../../src/plugins/contracts/reviewer.types.ts";
import type { ReviewDiff } from "../../src/plugins/manifest.ts";

/** Whether a login is the reviewer's own account. */
export type ReviewerAuthorTest = (login: string) => boolean;

/** What the re-review prompt is written from: the pull request, its head, the reviewer's words and the ticket's decisions. */
export type RereviewWordsOptions = { number: number; head: string; standingAt?: string; pr: string; roleFile: string; replies: readonly ReviewerReply[]; body?: readonly ReviewBodyLine[]; decided?: readonly ReviewBodyLine[]; planChanged?: readonly ReviewBodyLine[]; unsupported?: readonly string[]; askedDecision?: true; doneWhen: string | null; decisions?: string; planDecisions?: string; escalation?: string; step?: ReviewStep; closing?: ReviewClosing; unrequiredRed?: readonly string[]; diff?: ReviewDiff; checkoutNote?: string };

/** What the answer since a standing review is read from: the pull request, its head and the lines written since. */
export type AnsweredSinceOptions = Readonly<{ number: number; head: string; standingAt?: string; body?: readonly ReviewBodyLine[]; decided?: readonly ReviewBodyLine[]; planChanged?: readonly ReviewBodyLine[]; replies: readonly ReviewerReply[] }>;

/** What has been answered since a review: its opening and its check, and the standing review it names. */
export type AnsweredSince = { since: string; check: string; standing: string };

/** The lines written since a review, as the re-review prompt reads them. */
export type ChangedWordsOptions = Readonly<{ body?: readonly ReviewBodyLine[]; decided?: readonly ReviewBodyLine[]; planChanged?: readonly ReviewBodyLine[]; replies: readonly ReviewerReply[] }>;

/** The gate's spare words a brief may carry: the decisions, the plan's decisions, the escalation, the step and the closing. */
export type GateSparesOptions = Readonly<{ decisions?: string; planDecisions?: string; escalation?: string; step?: ReviewStep; closing?: ReviewClosing }>;
