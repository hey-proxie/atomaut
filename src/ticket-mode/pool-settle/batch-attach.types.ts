import type { Order } from "../plan-claims/batch-order.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { GivenUp, HandBack } from "./plan-attach.types.ts";

/** The members and the pass of a batch run, as the pass ends them. */
export type Settling = Readonly<{ name: string; members: readonly Entry[]; still: readonly Entry[]; planDir: string; handedBack: ReadonlyMap<string, HandBack>; misplaced: ReadonlyMap<string, string>; placed: ReadonlyMap<string, string>; order: Order }>;

/** What a batch's attach that threw `err` leaves: the run's `members`, and those `handedBack` or `attached` in the pass that threw. */
export type BatchFailure = Readonly<{ err: unknown; members: readonly Entry[]; handedBack: ReadonlyMap<string, HandBack>; attached: ReadonlySet<string> }>;

/** Which batch members get a fresh planning run: those of `still` that `replans` names, whose folders are under `planDirectory`. */
export type FreshChoice = Readonly<{ still: readonly Entry[]; planDir: string; replans: (key: string) => boolean }>;

/** What a batch's given-up attach settles: the members `still` in the run, those `attached` in the pass that failed, which of them were handed back for a person's reason (`ofPerson`), and why it was `given` up. */
export type BatchGivenUp = Readonly<{ still: readonly Entry[]; attached: ReadonlySet<string>; ofPerson: (key: string) => boolean; given: GivenUp }>;

/** The members of a batch whose attach was given up, settled as {@link giveUpBatch} decided: `fresh` are the members given a fresh planner, and the run `parks` when any member is left to a person. */
export type GivenUpSettling = BatchGivenUp & Readonly<{ fresh: ReadonlyMap<string, readonly string[]>; parks: boolean }>;

/** The members of a batch attach, by the plan they are attached with. */
export type AttachMembersRequest = Readonly<{ name: string; members: readonly Entry[]; handedBack: Map<string, HandBack>; attached: Set<string> }>;

/** A member of a batch that is sent back, if it is asked, with the plan directory it is sent back to. */
export type SendBackIfAskedRequest = Readonly<{ ctx: PoolContext; entry: Entry; members: readonly Entry[]; planDir: string }>;

/** A plan attached on its own: the pool, its key, the plan directory, and what is attached and handed back. */
export type PlanOneRequest = { ctx: PoolContext; key: string; planDir: string; attached: Set<string>; handedBack: Map<string, HandBack> };
