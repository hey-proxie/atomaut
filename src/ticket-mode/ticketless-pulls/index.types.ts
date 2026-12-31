import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { CancelledTries } from "../pr-state-machine/cancelled-run-transitions.types.ts";
/** The tries to keep for the pull request (none when it has none at its head), and the stop to list when the board has stopped rerunning it. */
export type GateAnswer = Readonly<{ tries: PullTries | undefined; stop: GateStop | undefined }>;

/** That the board stopped rerunning the cancelled runs that block a pull request at its head (A11-618): when it did (ms), and its words, which follow the pull request's label. */
export type GateStop = Readonly<{ at: number; words: string }>;

/** Why the board could not hand a pull request off to a ticket (HEY-157): its words, which start the signal's act, and since when an approved pull request has conflicted (null when it has not), which lists the conflict case. */
export type FailedHandOff = Readonly<{ words: string; conflictSince: number | null }>;

/** What the ledger holds of one pull request at one head: the case, when it was first seen, the ticket filed (null before), when, whether it is queued, and the words and the time (ms) of the last refusal that holds the next try off. */
export type HandOff = Readonly<{ case: HandOffKind; firstSeen: number; key: string | null; filedAt: number | null; queued: boolean; refused: string | null; retryAt: number | null }>;

/** The entries of the ledger, each under `<url>@<head>`. */
export type HandOffLedger = Readonly<Record<string, HandOff>>;

/** The two cases of a hand-off. */
export type HandOffKind = "changes-requested" | "conflict";

/** A case that holds at `head`: who took the side (the reviewer who requested changes, or the one who approved), and, for changes requested, when (ms) the review was posted. */
export type HandOffCase = Readonly<{ kind: HandOffKind; head: string; by: string; reviewedAt: number }>;

/** What a hand-off reads of one pull request. */
export type HandOffRead = Readonly<{ url: string; state: ReviewState; feedback: PullFeedback | null }>;

/** The reruns taken and refused of one pull request's cancelled runs at one head, whether the board stopped, and when it did (ms); and the rerun of its failed checks. */
export type PullTries = CancelledTries & Readonly<{ head: string; stoppedAt?: number; red?: RedRerun }>;

/** The one rerun of a head's failed checks (HEY-635): when it was asked for (ms), when the failure it answers finished, and why the host refused it, when it did. */
export type RedRerun = Readonly<{ at: number; failedAt: number; refused?: string }>;

/** Every pull request's tries, by the pull request's address. */
export type RerunTries = Readonly<Record<string, PullTries>>;
