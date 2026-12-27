import type { PullRead } from "../board-view/pull-review-state.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import type { ReviewerRef } from "../../plugins/contracts/reviewer.types.ts";
import type { StartAnswer } from "./reviewer-start-attempts.types.ts";

/** A dialog a reviewer is stopped on (A11-496): its first line, and whether one fresh reviewer may be tried in its place. */
export type StuckDialog = Readonly<{ first: string; restart: boolean }>;

/** What a look is made with: the pool, the reviewer port, the pull request, and the state the last look read, with whether its start may be early. */
export type LookRequest = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; given: Readonly<{ state?: ReviewState; early?: boolean }> }>;

/** What a look at a head answers: the state it was read in, and the unposted verdict's text when there is one. */
export type LookResult = Readonly<{ state: ReviewState; unposted: string | null }>;

/** What a look is given: a state read already, and whether the look is early. */
export type GivenLook = Readonly<{ state?: ReviewState; early?: boolean }>;

/** A look that is given only whether it is early. */
export type EarlyGiven = Readonly<{ early?: boolean }>;

/** The starts and postings a look settles: what was carried, whether a review is posted, the unposted text, and the start made. */
export type LookStarts = Readonly<{ carried: boolean; posted: boolean; unposted: string | null; started: StartAnswer | null }>;

/** Whether a review is posted at the head. */
export type PostedPart = Readonly<{ posted: boolean }>;

/** Whether a start was carried, and whether a review is posted. */
export type CarriedAndPosted = Readonly<{ carried: boolean; posted: boolean }>;

/** Whether a review is posted, and whether a start is startable. */
export type PostedAndStartable = Readonly<{ posted: boolean; startable: boolean }>;

/** Whether a start is startable, and whether the look is early. */
export type StartableAndEarly = Readonly<{ startable: boolean; early?: boolean }>;

/** Whether a reviewer is reviewing, and whether a review is posted. */
export type ReviewingAndPosted = Readonly<{ reviewing: boolean; posted: boolean }>;

/** What a pull request read found at its head: the reviewer's state, the start made, and the dialog or claim it has. */
export type PullFound = Readonly<{ reviewing: boolean; carried: boolean; started: StartAnswer | null; unposted: string | null; tookOver: string | undefined; unclaimed: PullRead["unclaimed"]; dialog: string | null }>;

/** A head that is asked of whether it is being reviewed. */
export type ReviewingAt = Readonly<{ url: string; state: ReviewState; reviewing: boolean }>;

/** The decision a head is owed, when there is one. */
export type DecisionPart = Pick<PullRead, "decision" | "late" | "question">;

/** A start for a head, and whether its restart is asked for. */
export type StartForRequest = Readonly<{ url: string; state: ReviewState; how?: Readonly<{ restarts?: true }> }>;

/** A pull request whose reviewer dialog is read again, with the dialog it was read with before. */
export type UnreadDialogRequest = Readonly<{ ctx: PoolContext; url: string; ref: ReviewerRef; before: PullRead | undefined; why: string }>;

/** A fresh reviewer that is started once, when the one it replaces is stuck on a dialog and is owed. */
export type FreshReviewerRequest = Readonly<{ url: string; state: ReviewState; stuck: StuckDialog; owed: boolean }>;

/** A state that is read again for a look, when it was not given. */
export type ReadForLookRequest = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; given: ReviewState | undefined }>;
