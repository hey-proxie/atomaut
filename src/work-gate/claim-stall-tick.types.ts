import type { WaitFacts } from "../holds/wait-condition.ts";
import type { readClaims } from "./claim-stall-tick/claim-row-readings.ts";
import type { ClaimFactsOfTick } from "./claim-stall-tick/claim-row-readings.types.ts";
import type { TrackerClaims, TrackerUnit } from "./claim-stall-tick/tracker-scopes.types.ts";
import type { readStallState, writeStallState, recordStalledNudges } from "../claims/claim-stall.ts";
import type { StallOrder } from "../claims/claim-stall.types.ts";
import type { ElsewherePrs, StallState } from "../claim-stall/stall-causes-and-claim-readings.ts";
import type { HostReads } from "../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts";
import type { readDeclarations } from "../agents/worker-state.ts";
import type { canaryWatching } from "./claim-stall-tick/declared-waits.ts";
import type { agentsFor, restartFor } from "./claim-stall-tick/herdr-reads-and-restart-memory.ts";

/** `null` is a tick that evaluated NO claim (a refused read), never "no claims" */
export type OnClaimFacts = (facts: ClaimFactsOfTick | null) => void;

/** A row's label history in ONE NAMED tracker: `io.labelEvents` is the home tracker's alone, and for another tracker's row number it would read the home row's. */
export type LabelEventsOf = (row: number, repository: string) => ReturnType<NonNullable<HostReads["labelEvents"]>>;

/** One line of the tick's report, written to stderr. */
export type LogLine = (line: string) => void;

/** Where the tick reports: its log, and the facts it is told (`null` when it evaluated no claim). */
export type TickReport = Readonly<{ log: LogLine; onFacts?: OnClaimFacts }>;

/** A source of the other declared trackers' claimed rows, asked for when the tick runs. */
export type TrackerClaimsSource = () => TrackerClaims[];

/** `evaluateClaims`'s inputs: the rows and their comments, the reads and seams, and the home tracker's facts. */
export type EvaluateClaimsInputs = {
  rows: any[]; claimedComments: any[] | null; openPrs: any[]; mergedPrs: any[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out reads the herdr restart time live, and `null` is a reading that found none, which tests pass to cover it
  restartAt?: number | null;
  elsewhere?: ElsewherePrs;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out lists herdr's workspaces live, and `null` is a listing that could not be read, which tests pass to cover it
  agents?: { label: string; status: string; }[] | null;
  agentSessions?: Map<string, string>;
  ledger?: () => string; io: HostReads; repo: string; now: number; stateDir: string;
  log: LogLine; read: typeof readStallState; write: typeof writeStallState; onFacts?: OnClaimFacts; record?: typeof recordStalledNudges;
  trackers?: TrackerClaims[]; labelEventsOf?: LabelEventsOf; waitFacts?: WaitFacts;
};

/** What the home tracker's and every other tracker's claims are read with, beside their own rows and memory: the open pull requests and the merged ones, the repository and the tick, the declarations and the watching flags, and the ledger, restart, agents and held rows. */
export type SharedReads = {
  openPrs: any[]; mergedPrs: any[] | null; elsewhere?: ElsewherePrs; repo: string; now: number; log: LogLine;
  declarations: ReturnType<typeof readDeclarations>; watching: ReturnType<typeof canaryWatching>; ledger: () => string;
  restart: ReturnType<typeof restartFor>; agents: ReturnType<typeof agentsFor>; heldBy: Map<string, number>;
};

/** What one tracker's claims read gives: the readings, the rows whose facts could not be built with the reason, and the orders of the rows closed to `product-manager`. */
export type ClaimsRead = ReturnType<typeof readClaims>;

/** One declared tracker's read: the unit and what its claims read gave. */
export type TrackerClaimsRead = { unit: TrackerUnit } & ClaimsRead;

/** The inputs of `claimStallTick`: the rows and reads it is given, each seam optional. */
export type ClaimStallTickInputs = {
  rows: any[]; claimedComments: any[] | null; openPrs: any[]; mergedPrs: any[] | null;
  elsewhere?: ElsewherePrs; io?: HostReads; repo?: string; now?: number;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out reads the herdr restart time live, and `null` is a reading that found none, which tests pass to cover it
  restartAt?: number | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out lists herdr's workspaces live, and `null` is a listing that could not be read, which tests pass to cover it
  agents?: { label: string; status: string; }[] | null;
  agentSessions?: Map<string, string>;
  stateDir?: string; log?: LogLine; ledger?: () => string;
  read?: typeof readStallState; write?: typeof writeStallState; onFacts?: OnClaimFacts; record?: typeof recordStalledNudges;
  trackers?: TrackerClaims[]; labelEventsOf?: LabelEventsOf;
  waitFacts?: WaitFacts;
};

/** Why a tick evaluates no claim: the open rows and the open pull requests, which may be `null`, and whether pacing skipped the rows. */
export type NoClaimAsk = { rows: any[] | null; prs: any[] | null; openRowsPaced: boolean };

/** The comments of the home tracker's claimed rows, which may be unread, and the log and facts they are reported with. */
export type HomeUnreadAsk = { held: any[]; claimedComments: any[] | null; log: LogLine; onFacts?: OnClaimFacts };

/** What the home tracker's claims are read with: its held rows, its comments, its memory and its waits. */
export type HomeClaimsAsk = {
  homeUnread: boolean; shared: SharedReads; held: any[]; claimedComments: any[] | null;
  homeBefore: StallState; waitFacts: WaitFacts | null;
  io: HostReads; onFacts?: OnClaimFacts;
};

/** The state the tick writes: the home tracker's memory, each declared tracker's, and the reads they advance from. */
export type StallMergeState = {
  homeUnread: boolean; homeBefore: StallState; home: ClaimsRead;
  units: TrackerUnit[]; others: TrackerClaimsRead[]; before: StallState; now: number;
};

/** The memory of one declared tracker, advanced by its own readings. */
export type UnitStateAsk = Readonly<{ before: StallState; others: TrackerClaimsRead[]; now: number; unit: TrackerUnit }>;

/** The orders and acked sessions of one tick, with the state directory they are kept in. */
export type SessionsAndOrdersAsk = {
  stateDir: string; everyHeld: any[]; agentSessions?: Map<string, string>; agents: unknown; homeUnread: boolean;
  home: ClaimsRead; units: TrackerUnit[]; others: TrackerClaimsRead[]; now: number; wakeLedger: () => string;
};

/** The orders the tick gives, the acked sessions it leaves behind, and where they are kept. */
export type SessionsAndOrders = { orders: StallOrder[]; ackedAfter: Record<string, string>; sessionsPath: string; kept: boolean };

/** The reads the shared part of a tick is built with: the held rows' declarations, watching, ledger and restart reads. */
export type SharedReadsTick = { everyHeld: any[]; watching: SharedReads["watching"]; ledger: SharedReads["ledger"]; declarations: SharedReads["declarations"] };

/** The other declared trackers' claimed rows, which can be read, and the reads they are read with. */
export type OthersReadAsk = { readable: TrackerUnit[]; shared: SharedReads; before: ReturnType<typeof readStallState> };

/** What each declared tracker in a tick was told and ordered: its units, its claims, and the acked sessions it is told with. */
export type TrackerToldAsk = {
  units: TrackerUnit[]; others: TrackerClaimsRead[]; sessions: Map<string, string> | null; acked: Record<string, string>; now: number; wakeLedger: () => string;
};

/** The orders a declared tracker's rows were told, and the acked-session entries they leave behind. */
export type TrackerToldResult = { orders: StallOrder[]; ackedAfter: Record<string, string> };

/** One declared tracker's unit, with what was told to it and the orders and acked sessions it adds. */
export type ToldUnit = Readonly<{ told: TrackerToldAsk; unit: TrackerUnit; orders: StallOrder[]; ackedAfter: Record<string, string> }>;

/** Evaluates the stall orders of one tick. */
export type StallOrderEvaluation = () => StallOrder[];
