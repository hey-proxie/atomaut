import type { HostConfig } from "../host/host-config.types.ts";
import type { DirtyPr, PoolReading } from "./claim-and-tick-readings.types.ts";
import type { ReadText } from "./index.types.ts";

/** A clock reading, in milliseconds, which the readings are made at. */
export type ClockInput = { now: number; };

/** `holds` is the count of `hold:` labels on one open pull request now. */
export type HoldCount = { number: number | string, holds: number };

/** `attempts` is the failing job names of each run on one head, oldest first; an empty list is a run that passed. */
export type RerunPr = { number: number | string, attempts: string[][] };

/** What `orgHealthReadings` is given for the three readings: `enabled` is the switch's decision, and each list is `null` for a refused read. */
export type ApprovedDirtyFacts = { enabled: boolean, prs: DirtyPr[] | null, holds: HoldCount[] | null, reruns: RerunPr[] | null };

/** The inputs of the approved-dirty readings: the clock, and the facts `ApprovedDirtyFacts` carries. */
export type ApprovedDirtyInput = ApprovedDirtyFacts & ClockInput;

/** The inputs of the same-way rerun reading: the runs on each pull request's head, or `null` for a refused read. */
export type SameWayRerunInput = { reruns: RerunPr[] | null; };

/** One pull request whose last two runs on its head failed the same jobs, with those jobs. */
export type RerunFailure = { pr: RerunPr; jobs: string[] };

/** The inputs of the holds-per-PR reading: the hold count of each open pull request, or `null` for a refused read. */
export type HoldsPerPrInput = { holds: HoldCount[] | null; };

/** The inputs of the approved-dirty reading: the clock, and the open pull requests (`null` for a refused read). */
export type ApprovedDirtyReadingInput = ClockInput & { prs: DirtyPr[] | null; };

/** One open pull request as the approved-REVIEW_REQUIRED reading needs it. `approvers` are the identities whose APPROVED review is on `head`, and `reviewDecision` is GitHub's, as read.
 * `heldSince` is when a tick FIRST SAW it approved and `REVIEW_REQUIRED`, kept across ticks by the caller, and `heldHead` is the head that stamp was taken on. A stamp taken on an older head
 * is not this head's age: a new head restarts the clock, so it clears the finding and is not a finding until it has been held on that head. `null` is a stamp no tick has taken.
 */
export type ApprovedRequiredPr = { number: number | string, open: boolean, reviewDecision: string | null, head: string, approvers: string[], heldHead: string | null, heldSince: number | null };

/** What `orgHealthReadings` is given for the reading: `enabled` is `health.approvedRequired`'s decision, and `prs` is `null` for a refused read. */
export type ApprovedRequiredFacts = { enabled: boolean, prs: ApprovedRequiredPr[] | null };

/** The inputs of the approved-REVIEW_REQUIRED readings: the clock, and the facts `ApprovedRequiredFacts` carries. */
export type ApprovedRequiredInput = ApprovedRequiredFacts & ClockInput;

/** The inputs of the approved-REVIEW_REQUIRED reading: the clock, and the open pull requests (`null` for a refused read). */
export type ApprovedRequiredReadingInput = ClockInput & { prs: ApprovedRequiredPr[] | null; };

/** One same-repository pull request classed OUTSIDE: its number, its author, its session label, and when the canary first saw it so. */
export type SessionPrOutsideItem = { number: number; author: string; session: string; since: number; };

/** `enabled` is `reviews.outsideSessionPr`'s decision; `prs` names each same-repository pull request with a `session:` label that is classed OUTSIDE, and `since` is when the canary first saw it so (`now` while the canary keeps no clock yet). `null` is a refused read. */
export type SessionPrOutsideFact = { enabled: boolean, prs: SessionPrOutsideItem[] | null };

/** The inputs of the session-PR-outside readings: the clock, and the facts `SessionPrOutsideFact` carries. */
export type SessionPrOutsideInput = SessionPrOutsideFact & ClockInput;

/** The inputs of the named session-PR-outside reading: the clock, and the pull requests classed OUTSIDE (`null` for a refused read). */
export type SessionPrOutsideReadingInput = ClockInput & { prs: SessionPrOutsideItem[] | null; };

/** Names an account's spender, given the points it used, or `null` when the ledger cannot say. */
export type SpenderLookup = (account: string, used?: number) => string | null;

/** The inputs of the pool-low reading: the pools read this tick (`null` when none was read), and the spender lookup. */
export type PoolLowInput = { pools: PoolReading[] | null; spenderOf?: SpenderLookup; };

/** Gives the host declaration, which is read when the spender is asked for. */
export type HostLookup = () => HostConfig;

/** The inputs of the spender sentence built when the host declaration could not be read: the account, its own ledger folder, and the amount it used. */
export type SpenderWithoutHostInput = { account: string; ownDirectory: string; used?: number; };

/** The inputs of the spender sentence for one pool's login: the account, its host, and the folders its ledgers are read from, with the seams a test uses. */
export type SpenderOfAccountInput = { account: string; host: HostConfig; ownDir: string; now?: number; read?: ReadText; used?: number; };

/** The inputs of the ledger path list: the host, and this process's own config directory. */
export type LedgerPathsInput = { host: HostConfig; ownDir: string; };
