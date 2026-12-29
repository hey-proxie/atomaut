import type { HostRepository } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import type { RoundEnd } from "../outcomes/round-end.types.ts";
import type { Order } from "../plan-claims/batch-order.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RunRecord } from "../queue/queue-transitions/run-endings.types.ts";
import type { GivenUp, HandBack, HandedBackOutcome } from "./plan-attach.types.ts";

/** The members and the pass of a batch run, as the pass ends them. */
export type Settling = Readonly<{ name: string; members: readonly Entry[]; still: readonly Entry[]; planDir: string; handedBack: ReadonlyMap<string, HandBack>; misplaced: ReadonlyMap<string, string>; placed: ReadonlyMap<string, string>; order: Order }>;

/** What a batch's attach that threw `err` leaves: the run's `members`, and those `handedBack` or `attached` in the pass that threw. */
export type BatchFailure = Readonly<{ err: unknown; members: readonly Entry[]; handedBack: ReadonlyMap<string, HandBack>; attached: ReadonlySet<string> }>;

/** Which batch members get a fresh planning run: those of `still` that `replans` names, whose folders are under `planDirectory`. */
export type FreshChoice = Readonly<{ still: readonly Entry[]; planDir: string; replans: (key: string) => boolean }>;

/**
 * How a batch member is handed back: on its `outcome`, at `at`, with the run's `record`, parked when the run `parks`; with `fresh`, the copies of its plan, it is queued again at once as a fresh planning run of its own,
 * briefed with the outcome's reason and keeping the round's record, with no hand-back logged (A11-492).
 */
export type MemberHandBack = Readonly<{ outcome: HandedBackOutcome; fresh?: readonly string[]; parks: boolean; at: number; record: RunRecord | undefined }>;

/** What a batch's given-up attach settles: the members `still` in the run, those `attached` in the pass that failed, which of them were handed back for a person's reason (`ofPerson`), and why it was `given` up. */
export type BatchGivenUp = Readonly<{ still: readonly Entry[]; attached: ReadonlySet<string>; ofPerson: (key: string) => boolean; given: GivenUp }>;

/** The members of a batch whose attach was given up, settled as {@link giveUpBatch} decided: `fresh` are the members given a fresh planner, and the run `parks` when any member is left to a person. */
export type GivenUpSettling = BatchGivenUp & Readonly<{ fresh: ReadonlyMap<string, readonly string[]>; parks: boolean }>;

/** How one batch member ends once its batch's attach was given up, at `at` and with the run's `record` for it. */
export type GivenUpMember = GivenUpSettling & Readonly<{ at: number; record: MemberHandBack["record"] }>;

/** What the board did with the repositories a batch's planner named that this machine holds no clone of (A11-355): the tickets it gave none, with why, and the key the host file holds the clone of each other under. */
export type Placing = Readonly<{ refused: ReadonlyMap<string, string>; placed: ReadonlyMap<string, string> }>;

/** The members of a batch attach, by the plan they are attached with. */
export type AttachMembersRequest = Readonly<{ name: string; members: readonly Entry[]; handedBack: Map<string, HandBack>; attached: Set<string> }>;

/** A member of a batch that ended: the pool, the batch being settled, the fresh plans it has, and what ends it. */
export type MemberEndedRequest = Readonly<{ ctx: PoolContext; settling: Settling; fresh: ReadonlyMap<string, readonly string[]>; parks: boolean; id: string | undefined; ends: ReadonlyMap<string, RoundEnd> }>;

/** A member of a batch that is sent back, if it is asked, with the plan directory it is sent back to. */
export type SendBackIfAskedRequest = Readonly<{ ctx: PoolContext; entry: Entry; members: readonly Entry[]; planDir: string }>;

/** A plan attached on its own: the pool, its key, the plan directory, and what is attached and handed back. */
export type PlanOneRequest = { ctx: PoolContext; key: string; planDir: string; attached: Set<string>; handedBack: Map<string, HandBack> };

/** A plan placed by the name of its repository: the repository, and which ones it is refused or placed in. */
export type PlaceNamedRequest = Readonly<{ key: string; named: HostRepository; refused: Map<string, string>; placed: Map<string, string> }>;

/** The adder of a blocking entry, which is told the keys it waits after. */
export type BlockingAdder = (key: string, after: readonly string[]) => Promise<unknown>;
