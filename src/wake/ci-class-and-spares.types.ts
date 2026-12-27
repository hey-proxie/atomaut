import type { CiFailure, classifyCiFailure, readCiFailure } from "../ci/ci-failure-class.ts";
import type { Gh } from "../ci/ci-failure-class.types.ts";
import type { Depth, readDepthState, reviewDepth } from "../review/review-depth.ts";
import type { redPullRequestOf } from "./exit-and-limits.ts";
import type { Enrichable } from "./exit-and-limits.types.ts";
import type { Exec } from "./release-line-and-seats/claim-spawner.types.ts";
import type { EnrichDependencies } from "./release-line-and-seats/enrich-and-rerun.types.ts";
import type { readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";

/** The seams a CI enrichment takes beside its dependencies: the reader, the classifier, the clock and the rerun's switch. */
export type CiEnrichSeams = { read?: typeof readCiFailure; classify?: typeof classifyCiFailure; now?: number; rerunFlags?: { readonly enabled: boolean } };

/** What reading the logs past the cap is given: the notes it writes, the settled-red orders, and the GitHub runner, reader and clock. */
export type ReadBeyondCap = { notes: Map<string, string>; reds: readonly Enrichable[]; gh: Gh; read: typeof readCiFailure; now: number };

/** What classifying the leading settled-red orders is given. */
export type ClassifyLeading = { notes: Map<string, string>; reds: readonly Enrichable[]; dependencies: EnrichDependencies; gh: Gh; now: number; read: typeof readCiFailure; classify: typeof classifyCiFailure; rerunFlags: { readonly enabled: boolean } };

/** What classifying one settled-red order is given. */
export type ClassifyOrder = { notes: Map<string, string>; order: Enrichable; dependencies: EnrichDependencies; gh: Gh; now: number; read: typeof readCiFailure; classify: typeof classifyCiFailure; rerunFlags: { readonly enabled: boolean } };

/** What asking the provider for a failure's class is given. */
export type ClassifyInto = { notes: Map<string, string>; order: Enrichable; dependencies: EnrichDependencies; classify: typeof classifyCiFailure; red: NonNullable<ReturnType<typeof redPullRequestOf>>; failure: CiFailure; rerunNote: string | null };

/** What the note of a classified failure is made from. */
export type ClassifiedNote = { rerunNote: string | null; decision: Awaited<ReturnType<typeof classifyCiFailure>>; red: NonNullable<ReturnType<typeof redPullRequestOf>>; failure: CiFailure };

/** The seams a review depth takes beside its dependencies: the reader and the chooser of a depth. */
export type DepthSeams = { read?: typeof readDepthState; depth?: typeof reviewDepth };

/** An order that may carry the depth a reviewer starts with. */
export type ReviewDepthed = { reviewDepth?: Depth };

/** What asking for one reviewer order's depth is given. */
export type DepthOrder<T> = { applied: Map<string, Depth>; order: T; dependencies: EnrichDependencies; gh: Gh; read: typeof readDepthState; depth: typeof reviewDepth };

/** The seams of pruning the gone kept claims: the existence check, the command runner, the primary checkout, and the environment. */
export type PruneOptions = { exists?: (path: string) => boolean; exec?: Exec; primary?: string; env?: Record<string, string> };

/** The spare registry a pool reads. */
export type SpareRegistryRef = { registry: string };

/** The workspace's agents, by label and status. */
export type AgentRows = { label: string; status: string }[];

/** The handoff queue and the delivery ledger a settlement reads and writes. */
export type LedgerPaths = { queuePath: string; ledgerPath: string };

/** What settling the ended sessions' orders is given. */
export type SettleArguments = { handoffs: ReturnType<typeof readHandoffs>; agents: AgentRows; queuePath: string; ledgerPath: string };

/** The reason a label is skipped, or null when it is not. */
export type LabelReason = (label: string) => string | null;

/** One Haiku worker that has reached a cap, and the sentence the brief and the row comment carry. */
export type Escalation = { row: number; session: string; reason: string };
