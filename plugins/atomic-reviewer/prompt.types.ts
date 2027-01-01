import type { ReviewBodyLine, ReviewClosing, ReviewerReply, ReviewStep } from "../../src/plugins/contracts/reviewer.types.ts";
import type { ReviewDiff } from "../../src/plugins/manifest.ts";

/** What the re-review prompt is written from: the pull request, its head, the reviewer's words and the ticket's decisions. */
export type RereviewWordsOptions = { number: number; head: string; standingAt?: string; pr: string; roleFile: string; replies: readonly ReviewerReply[]; body?: readonly ReviewBodyLine[]; decided?: readonly ReviewBodyLine[]; planChanged?: readonly ReviewBodyLine[]; unsupported?: readonly string[]; askedDecision?: true; doneWhen: string | null; decisions?: string; planDecisions?: string; escalation?: string; guidance?: string; step?: ReviewStep; closing?: ReviewClosing; unrequiredRed?: readonly string[]; diff?: ReviewDiff; checkoutNote?: string };

/** The gate's spare words a brief may carry: the decisions, the plan's decisions, the escalation, the step and the closing. */
export type GateSparesOptions = Readonly<{ decisions?: string; planDecisions?: string; escalation?: string; guidance?: string; step?: ReviewStep; closing?: ReviewClosing }>;
