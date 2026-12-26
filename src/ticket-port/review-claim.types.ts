/** A piece of work that runs while a fake gh is first on the PATH. */
export type FirstOnPathWork = () => void;

/** One status under the claim's context: its id (GitHub's order between two of the same second), its description, and when GitHub wrote it, in ms. */
export type ClaimEntry = Readonly<{ id: number; description: string; created: number }>;

/**
 * What a claim's description says, or null for a description that is neither form. A claim reads `claimed by <instance> at <time>, lease <N> min`;
 * the finished form the door writes reads `<verdict> by <instance> at <time>`, with the verdict `convinced` or `not-convinced`.
 */
export type ClaimDescription = Readonly<{ kind: "claim"; instance: string }> | Readonly<{ kind: "finished"; instance: string; verdict: string }>
  | Readonly<{ kind: "released"; instance: string }>;

/** The step of a claim that failed: the `read` before it, the `write` of the claim itself, or the `readback` that checks it landed (A11-172). */
export type ClaimStep = "read" | "write" | "readback";

/**
 * What a claim attempt answers. `won`: this instance holds the head, and `tookOver` names the expired claim it took over, if one was. `held`: another
 * instance holds it, since `since`. `finished`: the review is already posted, so nothing is started. `unclaimed`: the claim could not be read or written,
 * so nothing is started either, and `step` says which step failed. `alone` (A11-172): GitHub refused the write of the claim after a clean read, no other
 * instance holds the head, and none has been seen within the lease, so the reviewer may start without a claim; `reason` is GitHub's.
 */
export type ClaimAnswer =
  Readonly<{ outcome: "won"; tookOver: string | null }> | Readonly<{ outcome: "held"; instance: string; since: number }>
  | Readonly<{ outcome: "finished"; description: string }> | Readonly<{ outcome: "unclaimed"; reason: string; step: ClaimStep }>
  | Readonly<{ outcome: "alone"; reason: string }>;

/** A claim: the instance that wrote it and when GitHub did. */
export type Claim = Readonly<{ instance: string; created: number }>;

/** What a listing of a head's claim entries came to: the entries to decide on, or the answer that ends the claim. */
export type Listing = Readonly<{ entries: readonly ClaimEntry[] }> | Readonly<{ answer: ClaimAnswer }>;

/** What the looking for a claim just written is made of. */
export type Looking = Readonly<{ now: number; read: () => Promise<Listing>; wait: (ms: number) => Promise<void>; clock: () => number }>;

/** The verdict, the instance that posted it and the time a posted review's description is written from. */
export type FinishedDescriptionOptions = { verdict: string; instance: string; now: number };

/** An instance and the time, in ms, of its claim or its release. */
export type InstanceAndTime = { instance: string; now: number };

/** The options of claimHead: the instance, the time, the reads and writes of the head, and the timing. */
export type ClaimHeadOptions = {
  instance: string; now: number; read: () => Promise<readonly ClaimEntry[]>; write: (description: string) => Promise<void>; wait?: (ms: number) => Promise<void>; clock?: () => number; rereview?: boolean; otherSeen?: () => number | null;
};

/** A read of a head's listing for one claim step: the entries, or the answer that ends the claim. */
export type HeadListingRead = (read: () => Promise<readonly ClaimEntry[]>, step: ClaimStep) => Promise<Listing>;

/** The options of claimOverFreeHead: the claim's options, and the head's entries as they were first read. */
export type ClaimOverFreeHeadOptions = {
  instance: string; now: number; read: () => Promise<readonly ClaimEntry[]>; write: (description: string) => Promise<void>; wait: (ms: number) => Promise<void>; clock: () => number; otherSeen: () => number | null; listingOfHead: HeadListingRead; entries: readonly ClaimEntry[];
};

/** The statuses of one head, the instance that asks, and the time. */
export type HeadEntriesAtTime = { entries: readonly ClaimEntry[]; instance: string; now: number };

/** The claim that holds a head once the claim's read-backs have settled. */
export type ClaimWinner = { winner: Claim };

/** A listing or read-back that ends the claim with its answer. */
export type EndedByAnswer = { answer: ClaimAnswer };

/** The last listing of the read-backs, and how many reads were made. */
export type ListingAndReads = { listed: Listing; reads: number };

/** The options of aloneOrRefused: the refused claim, the instance, the time, the reads and the last-seen asker. */
export type AloneOrRefusedOptions = {
  refused: Extract<ClaimAnswer, { outcome: "unclaimed" }>; instance: string; now: number; read: () => Promise<Listing>; otherSeen: () => number | null;
};

/** An error that may carry the stderr a failed command printed. */
export type ErrorWithStderr = { stderr?: unknown };

/** Reads the statuses of one head under the claim's context. */
export type ClaimEntriesRead = () => Promise<readonly ClaimEntry[]>;

/** The statuses of one head, and the instance that asks. */
export type HeadEntriesOfInstance = { entries: readonly ClaimEntry[]; instance: string };

/** What a claim step's action gives: the promise of its value. */
export type AttemptAction<T> = () => Promise<T>;

/** The value of a claim step that worked, or the unclaimed answer for a step that threw. */
export type AttemptResult<T> = Readonly<{ value: T }> | Readonly<{ unclaimed: Extract<ClaimAnswer, { outcome: "unclaimed" }> }>;
