import type { PoolContext } from "../pool/pool-context.ts";
import type { ReviewerPort,ReviewState } from "../reviewer-port/reviewer-port.ts";
import type { StartAnswer } from "./reviewer-start-attempts.types.ts";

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
