import type { DeclaredIdentities } from "../../../review/review-trust.ts";
import type { readTrunkRed } from "../../../trunk/trunk-red.ts";
import type { trackerReadings } from "../../../work-gate-program.ts";
import type { GhRun, GhRunInRepository } from "../../index.types.ts";
import type { withScopedPrOwners } from "../../pr-owners.ts";
import type { ResolverDefect } from "../../pr-owners.types.ts";
import type { Scope, ScopeRepository } from "../../vocabulary.ts";
import type { codeReadings, readLanes, tickedReadingsOf } from "./scope-tick-readings.ts";

/** The primary tracker's open rows, handed to the scopes that have none of their own: the repository they live in, and where the session labels' ending is read. */
export type HomeRows = { rows: any[]; repo: string; io?: Parameters<typeof withScopedPrOwners>[2]["io"]; };

/** The `main` of one scope as read: `undefined` for a scope with no code repository, or a `main` that could not be read. */
export type ScopeTrunkRed = ReturnType<typeof readTrunkRed> | undefined;

/** One keyed scope's `main` as read, with the repository it is of. */
export type KeyedTrunkRed = { repo: string | undefined; red: ScopeTrunkRed; };

/** What `recordTickFailures` is given: the primary's `main`, the open pull requests, each keyed scope's `main`, the state directory and the clock. */
export type RecordTickFailuresInput = { trunkRed: ReturnType<typeof readTrunkRed>; prs: any[]; keyedTrunkReds?: KeyedTrunkRed[]; stateDir?: string; now?: number; };

/** The options of `otherScopeTicks`: whether the org is draining, and the primary tracker's rows. */
export type OtherScopeTicksOptions = { drain: boolean; home?: HomeRows; };

/** A scope that is not the primary, with the lanes read for it. */
export type ScopeWithLanes = { scope: Scope; read: ReturnType<typeof readLanes>; };

/** One lane's read: given the runner of its repository, it returns the lane's listing, or `null` when the read was refused. */
export type LaneRead = (run: GhRun) => any[] | null;

/** What `laneOf` is given: the scope, the repository of the lane, the runner `gh` is called through, and the read. */
export type LaneOfInput = { scope: Scope; part: ScopeRepository | null; run: GhRunInRepository; read: LaneRead; };

/** One tracker-lane reading, made from a scope's open rows and its Ready rows. */
export type TrackerReadingFunction = (lists: { allOpen: any[]; rows: any[]; }) => Omit<ReturnType<typeof trackerReadings>, "chairmanRows"> & { chairmanRows?: Set<number>; };

/** The per-tick reads a scope tick takes beyond its lanes: the code lane's reading and the tracker lane's. */
export type ScopeReadings = { code: typeof codeReadings; tracker: TrackerReadingFunction; };

/** The lanes of one scope tick: the sibling repositories' open pull requests, and the primary tracker's rows when the scope has none of its own. */
export type ScopeTickLanes = ReturnType<typeof readLanes> & { siblingPrs?: any[]; home?: HomeRows; };

/** What `scopeTick` is given: whether the org is draining, the lanes and readings, the declared identities and the ownerless-ask reading. */
export type ScopeTickInput = { drain: boolean; read?: ScopeTickLanes; readings?: ScopeReadings; identities?: DeclaredIdentities; ownerlessAsk?: boolean; };

/** What `scopeTick` gives: its orders, the rows it could not own, the listings refused, the owners' defects, the `main` as read, and the repository of that `main`. */
export type ScopeTickResult = { orders: any[]; blocked: any[]; refused: string[]; defects: ResolverDefect[]; trunkRed: ScopeTrunkRed; repo: string | undefined; };

/** What `decideOf` is given: the scope, its lanes, what was ticked from them, and the drain, identities and ownerless-ask readings. */
export type DecideOfInput = { scope: Scope; read: ReturnType<typeof readLanes>; ticked: ReturnType<typeof tickedReadingsOf>; drain: boolean; identities: DeclaredIdentities | undefined; ownerlessAsk: boolean | undefined; };

/** What `ownedPrsOf` is given: the scope's own open rows, and the primary's rows when the scope has no tracker of its own. */
export type OwnedPrsSeams = { own: any[]; home?: HomeRows; };

/** The pull requests of a scope, each with the owner its ladder found, and the defects of the owners that could not be found. */
export type OwnedPrs = { prs: any[]; defects: ResolverDefect[]; };

/** What `refusedListings` is given: the lists read for a scope, `null` for a refused read, and the scope they name. */
export type RefusedListingsInput = { prs: any[] | null; readyRows: any[] | null; scope: Scope; };
