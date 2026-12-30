import type { RoundEnd } from "../../outcomes/round-end.types.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { RunRecord } from "../../queue/queue-transitions/run-endings.types.ts";
import type { GivenUpSettling, Settling } from "../batch-attach.types.ts";
import type { HandedBackOutcome } from "../plan-attach.types.ts";

/**
 * How a batch member is handed back: on its `outcome`, at `at`, with the run's `record`, parked when the run `parks`; with `fresh`, the copies of its plan, it is queued again at once as a fresh planning run of its own,
 * briefed with the outcome's reason and keeping the round's record, with no hand-back logged (A11-492).
 */
export type MemberHandBack = Readonly<{ outcome: HandedBackOutcome; fresh?: readonly string[]; parks: boolean; at: number; record: RunRecord | undefined }>;

/** How one batch member ends once its batch's attach was given up, at `at` and with the run's `record` for it. */
export type GivenUpMember = GivenUpSettling & Readonly<{ at: number; record: MemberHandBack["record"] }>;

/** A member of a batch that ended: the pool, the batch being settled, the fresh plans it has, and what ends it. */
export type MemberEndedRequest = Readonly<{ ctx: PoolContext; settling: Settling; fresh: ReadonlyMap<string, readonly string[]>; parks: boolean; id: string | undefined; ends: ReadonlyMap<string, RoundEnd> }>;
