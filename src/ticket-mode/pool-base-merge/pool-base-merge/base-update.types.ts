// @ts-check
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { UpdateBranchResult } from "../../../plugins/contracts/code-host/pull-writes.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { BaseMerge } from "../../pool-settle/pool-outcome.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { OpenPull } from "./kept-reads.types.ts";

/** What the base merge settles an update answer with: the pool `context`, the run `entry`, its pull request `pull`, the head `head`, what is already recorded of the base merge `known`, the step needed `kind` and the host's answer `result`. */
export type BaseMergeSettle = Readonly<{ ctx: PoolContext; entry: Entry; pull: OpenPull; head: string; known: BaseMerge | undefined; kind: "merging" | "behind"; result: UpdateBranchResult }>;

/** What decides whether a base merge is asked of the host at all. */
export type StopBeforeAskInput = { ctx: PoolContext; entry: Entry; pull: OpenPull; kind: "merging" | "behind"; head: string; known: BaseMerge | undefined; unmoved: boolean };

/** A host's refusal of a base merge, and what is recorded of it. */
export type RefusalInput = { ctx: PoolContext; entry: Entry; url: string; head: string; known: BaseMerge | undefined; base: PullFeedback["base"]; reason: string };

/** What the board knows of a base merge, when asking whether it was tried. */
export type WasTriedInput = { known: BaseMerge | undefined; head: string; entry: Entry; url: string; now: number };
