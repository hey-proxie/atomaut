/** The types of spawn-claimability-and-refusals.ts. */
import type { lookupOpenPrFiles } from "../../row-claim/file-overlap-rule.ts";

/** Runs one of GitHub's commands with its arguments, and gives its output. */
export type GhCommandRunner = (commandArguments: string[]) => string;

/** A tracker's key, and the repository it names. */
export type TrackerRepository = { key: string; repo: string; };

/** The order whose cause names the row, and whether it starts a fresh engineer. */
export type ClaimOrder = { causeKey: string; startFresh?: boolean; };

/** The order whose cause names the row. */
export type OrderCause = { causeKey: string; };

/** The key a route is filed under: the bare number of the first tracker's row, or `key#number` for another tracker's. */
export type RouteKey = number | string;

/** The seams the claim's check uses, each optional, and the trackers' repositories. */
export type SpawnClaimabilityOptions = { run?: GhCommandRunner; post?: GhCommandRunner; warn?: (line: string) => void; repos?: readonly TrackerRepository[]; };

/** The seams the refusal's comment on a chairman row uses, each optional. */
export type ClaimRefusalOptions = { run?: GhCommandRunner; post?: GhCommandRunner; warn?: (line: string) => void; };

/** The check of one order: the reason the claim would refuse it, or null when it would not. */
export type ClaimCheck = (order: ClaimOrder) => string | null;

/** The reader of a tracker's open pull requests, which the claim asks once per tracker. */
export type OpenPrsReader = (trackerRepository?: string) => ReturnType<typeof lookupOpenPrFiles>;

/** The inputs of the claim's check for one order: the seams, and the trackers' repositories. */
export type ClaimabilityInput = { order: ClaimOrder; run: GhCommandRunner; post: GhCommandRunner; warn: (line: string) => void; readOpenPrs: OpenPrsReader; repos?: readonly TrackerRepository[]; };

/** The seams that read the open pull requests of a tracker, and the cache they are read into. */
export type OpenPrsReaderOptions = { run: GhCommandRunner; warn: (line: string) => void; repos?: readonly TrackerRepository[]; };

/** The inputs of reading one tracker's open pull requests, once. */
export type ReadOpenPrsAtInput = { openPrsOf: Map<string, ReturnType<typeof lookupOpenPrFiles>>; trackerRepo: string | undefined; run: GhCommandRunner; warn: (line: string) => void; repos?: readonly TrackerRepository[]; };

/** Why the claim would not take a row now: the line the journal prints, and `key`, which names the CAUSE so a row is told of it once. */
export type ClaimHold = { reason: string; key: string; waits: boolean; };

/** The seams the claim's checks of a row go through, and the row's tracker. */
export type ClaimHoldOptions = { run: GhCommandRunner; warn: (line: string) => void; readOpenPrs: OpenPrsReader; chairman: boolean; repos?: readonly TrackerRepository[]; repo?: string; };

/** The seams of the `blockedBy` check of a row, and the row's tracker. */
export type BlockedHoldOptions = { run: GhCommandRunner; repo?: string; };

/** The seams of the file-overlap check of a row, and the row's tracker. */
export type B4HoldOptions = { run: GhCommandRunner; warn: (line: string) => void; readOpenPrs: OpenPrsReader; chairman: boolean; repos?: readonly TrackerRepository[]; repo?: string; };

/** A pull request whose files a row's Region overlaps, and the reason the file-overlap rule gives. */
export type PrOverlap = { pr: NonNullable<ReturnType<typeof lookupOpenPrFiles>>[number]; reason: string; };

/** The inputs of finding the overlap of a row with the open pull requests. */
export type OverlapOfInput = { mine: string[]; row: number; repo?: string; readOpenPrs: OpenPrsReader; warn: (line: string) => void; name: string; };

/** The inputs of the hold a file overlap makes: the overlap, and whether the row is the chairman's. */
export type OverlapHoldInput = { name: string; overlap: PrOverlap; chairman: boolean; run: GhCommandRunner; warn: (line: string) => void; repos?: readonly TrackerRepository[]; };

/** A pull request that may name its repository, when it is not the first tracker's. */
export type PullRequestRepository = { repo?: string; };

/** A pull request, by its number. */
export type PullRequestNumber = { number: number; };

/** The seams the merge-queue read goes through. */
export type MergeQueueOptions = { run: GhCommandRunner; warn: (line: string) => void; repos?: readonly TrackerRepository[]; };

/** The seams a chairman row's hold is written on the row through. */
export type ChairmanRowOptions = { run: GhCommandRunner; post: GhCommandRunner; warn: (line: string) => void; };
