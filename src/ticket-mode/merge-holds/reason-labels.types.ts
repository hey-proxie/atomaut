import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { HoldReasonChange } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Holds } from "./decide.types.ts";

/** What the board knows of one pull request's reason label: the one it put, or, after a change the code host did not confirm, every one that may be on. */
export type PutLabel = string | readonly string[];

/** {@link PutLabel} of each pull request that may carry a reason label, by its address. */
export type PutLabels = Readonly<Record<string, PutLabel>>;

/** What is to be done for one pull request: the `change` to its labels, or, with none, only to drop it from the record. */
export type LabelDue = Readonly<{ url: string; change: HoldReasonChange | null }>;

/** What the sweep knows of merges: a pull request already known to have merged, and a read of the code host that says whether one has. */
export type MergeReads = Readonly<{ isKnownMerged: (url: string) => boolean; hasMerged: (url: string) => Promise<boolean> }>;

/** What the labels due are worked out from: the board, the labels it has `put`, its holds and its merges. */
export type LabelledBoard = Readonly<{ context: PoolContext; put: PutLabels; held: Holds; merges: MergeReads }>;

/** A pool context whose code host can label the reason of a hold. */
export type LabellingContext = PoolContext & Readonly<{ codeHost: Offering<CodeHost, "labelHoldReason"> }>;
