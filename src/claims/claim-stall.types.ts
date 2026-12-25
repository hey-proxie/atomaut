import type { ClaimFacts, Reading } from "../claim-stall/stall-causes-and-claim-readings/claim-types.types.ts";
import type { ListedAgent } from "../claim-stall/stall-causes-and-claim-readings/gone-holder-reading.types.ts";
import type { RowComment } from "./claim-record.types.ts";
import type { redOwnPrs } from "./idle-claimant.ts";

/** A claim's facts and its reading this tick, as the stall tick pairs them. */
export type ReadingOfClaim = { facts: ClaimFacts; reading: Reading; };
/** The reading of a release: the `release` member of {@link Reading}, whose `why` says what was released and why. */
export type ReleaseReading = Extract<Reading, { kind: "release"; }>;
/** The options that say whether the account is limited, so no release is ordered; by default read from the account at `now`. */
export type AccountPausedOption = { accountPaused?: boolean; };
/** A function that writes one line of the tick's log. */
export type LogSink = (line: string) => void;
/** The inputs of one idle-claimant nudge order. */
export type IdleNudgeInput = { facts: ClaimFacts; nudgedAt: number; idleMs: number; nudge?: number; };
/** The inputs of the prompt that an idle holder is nudged with. */
export type IdleNudgePromptInput = { facts: ClaimFacts; idleMs: number; nudge: number; built: boolean; red: ReturnType<typeof redOwnPrs>; counted: boolean; };
/** The merged pull request a release names, and the answer the row is held for, when the reading names one. */
export type MergedPrMemory = { mergedPr: number; answer: string; mergedPrRepoKey?: string; mergedPrHead?: string; } | {};
/** The open pull requests a release names, and the answer the row is held for, when the reading lists any. */
export type OpenPrMemory = { openPrs: number[]; answer: string; openPrRepoKeys?: (string | undefined)[]; } | {};
/** A release's merged pull request, with its repository key when it is in another tracked repository. */
export type MergedPrNamed = { mergedPr?: number; mergedPrRepoKey?: string; };
/** A release's open pull requests, each with its repository key when it is in another tracked repository. */
export type OpenPrsNamed = { openPrs?: number[]; openPrRepoKeys?: (string | undefined)[]; };
/** The inputs of one stall order: the claim and its reading, the tick's time, and whether the account is limited. */
export type StallOrderInput = { facts: ClaimFacts; reading: Reading; now: number; accountPaused: boolean; };
/** The inputs of the restart notices of one tick: the claim readings, herdr's session ids, the ids each slot was last told about, and whether the ledger shows a key delivered. */
export type RestartNoticesInput = { readings: ReadingOfClaim[]; sessions: Map<string, string> | null; acked: Record<string, string>; delivered: (key: string) => boolean; };
/** The restart notice orders of one tick, and the session id each slot is now remembered with. */
export type RestartNotices = { orders: StallOrder[]; after: Record<string, string>; };
/** The state one restart step is decided from: a claim's facts and reading, the session ids, the remembered ids, the delivery test, and the orders so far. */
export type RestartStep = { facts: ClaimFacts; reading: Reading; sessions: Map<string, string> | null; acked: Record<string, string>; delivered: (key: string) => boolean; orders: StallOrder[]; };
/** What one restart step keeps for its slot: the slot's key and the session id remembered for it. */
export type RestartStepResult = { slot: string; kept: string | undefined; };
/** A pull request GitHub says closed the row: ANY of them, in any tracked repository. */
export type ClosingPr = { number: number, headRefName?: string, title?: string };
/** A CLOSED row that still carries the claim label, as `gh issue list --state closed --label in-progress` returns it. */
export type ClosedClaimedRow = { number: number, title?: string, labels?: ({ name?: string } | string)[], comments?: RowComment[], closedByPullRequestsReferences?: ClosingPr[] };
/** The inputs of the closed rows' release orders for one tick. */
export type ClosedClaimsInput = { rows: ClosedClaimedRow[] | null; agents: ListedAgent[] | null; repo: string; isInstance: (session: string) => boolean; log?: LogSink; trackerRepo?: string; said?: Record<string, string>; };
/** The seams of one closed row: herdr's agents, the repository, the instance test, the log, the tracker, and the own-pull-request memory. */
export type ClosedRowSeams = { agents: ListedAgent[] | null; repo: string; isInstance: (session: string) => boolean; log: LogSink; trackerRepo?: string; said?: Record<string, string>; };
/** One closed row's order, or none, with the own-pull-request stand it said. */
export type ClosedRowOrder = { order: StallOrder | null; ownClose: OwnCloseStand | null; };
/** The key and the stand of an own-pull-request line: `tracker#row` and `session#pull request`. */
export type OwnCloseStand = { key: string; stand: string; };
/** The closing pull request of a row that is the claimant's own, with its stand, when one is. */
export type OwnCloseOf = { own: ClosingPr | undefined; ownClose: OwnCloseStand | null; };
/** The seams of a closed row's release: the row, its session, branch and worktree, herdr's state of the session, the repository, the instance test, and where the not-read reason is said. */
export type ClosedReleaseDependencies = { row: ClosedClaimedRow; session: string; branch: string | null; worktree: string | null; agents: ListedAgent[] | null; repo: string; isInstance: (session: string) => boolean; log: LogSink; };
/** The closed rows' release orders, and the own-pull-request stands this tick said (`tracker#row` -> `session#pull request`). */
export type ClosedClaims = { orders: StallOrder[]; stands: Record<string, string>; };

/** Why and for what a claim is released, carried by a stall order so the performer can act. */
export type ReleaseRequest = { row: number, tracker?: string, session: string, why: "stalled" | "blocked" | "merged" | "gone" | "closed" | "wait", branch: string | null, worktree: string | null, idleMinutes: number | null, nudgedAt: number | null, edges?: number[], waiting?: string, mergedPr?: number, mergedPrRepoKey?: string, mergedPrHead?: string, openPrs?: number[], openPrRepoKeys?: (string | undefined)[], answer?: string, interrupt?: boolean, nudges?: number };

/** One order the stall tick gives: a nudge, a release or a notice, to one session about one row. */
export type StallOrder = { session: string, cause: string, subject: string, discriminator: string, prompt: string, causeKey: string, title?: string, release?: ReleaseRequest, resume?: boolean };

/** Puts back a stream writer a test replaced. */
export type Restore = () => void;
