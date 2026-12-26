import type { ClaimFacts, ElsewherePrs, Reading, StallState } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import type { HostReads } from "../../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts";
import type { StallOrder } from "../../claims/claim-stall.types.ts";
import type { VerifiedCloseOrder } from "../../claims/idle-claimant.types.ts";
import type { readDeclarations } from "../../agents/worker-state.ts";
import type { WaitFacts } from "../../holds/wait-condition.ts";
import type { LineSink } from "../index.types.ts";
import type { ListedPaneStatus } from "./index.types.ts";

/** A claim's moves: when it was claimed, and the last comment, commit, push and merge on it. */
export type ClaimMoves = { claimedAt: number, comment: number | null, commit: number | null, push: number | null,
  openPrs: { createdAt?: string, labels?: ({ name?: string } | string)[], number?: number, repoKey?: string, reviewDecision?: import("../../claims/idle-claimant.types.ts").IdlePr["reviewDecision"],
  checksPending?: boolean }[], mergedAt: number | null };

/** The claim moves of a tick by row, and the rows whose facts were not read, with why. */
export type ClaimFactsOfTick = { moves: Map<number, ClaimMoves>, skipped: Map<number, string> };

/** The options of `readClaims`: the rows held and read, and the host's facts the readings are made from. */
export interface ReadClaimsOptions {
  held: any[]; byRow: Map<number, any[]>; openPrs: any[]; mergedPrs: any[] | null;
  elsewhere?: ElsewherePrs; io: HostReads; repo: string; now: number; restart: number | null;
  agents: ListedPaneStatus[] | null;
  before: StallState; log: LineSink; ledger: () => string; declarations: ReturnType<typeof readDeclarations>;
  key: string; trackerRepo: string; heldBy: Map<string, number>;
  waitFacts: WaitFacts | null;
  watching: ReadonlySet<string> | null;
}

/** The readings of one tick's claims, the rows skipped with why, and the orders the verified closes give. */
export interface ClaimReadings {
  readings: { facts: ClaimFacts; reading: Reading; }[];
  skipped: Map<number, string>;
  closes: StallOrder[];
}

/** The state one tick's held-row scan carries: the options, where the log line says, how a row is named, and the readings so far. */
export interface HeldRowsScan extends ReadClaimsOptions {
  where: string;
  mention: (row: number) => string;
  sink: ClaimReadings;
}

/** A held row whose claim facts were built for one session. */
export interface HeldClaimRecord {
  built: ClaimFacts;
  row: any;
  session: string;
}

/** The inputs of `readOneClaim`: the built facts, the row and its session, and the tick's readings. */
export interface OneClaimInput {
  built: ClaimFacts;
  row: any;
  session: string;
  declarations: ReturnType<typeof readDeclarations>;
  ledger: () => string;
  before: StallState;
  trackerRepo: string;
  now: number;
  agents: ListedPaneStatus[] | null;
  byRow: Map<number, any[]>;
  where: string;
  mention: (row: number) => string;
  restart: number | null;
  key: string;
  log: LineSink;
}

/** One claim's reading: its facts, the reading, and the verified close if the holder closed the row. */
export interface OneClaimReading {
  facts: ClaimFacts;
  reading: Reading;
  closed: VerifiedCloseOrder | null;
}

/** The remembered stall state a reading is judged against. */
export interface RememberedInput {
  entry: StallState[string] | undefined;
  session: string;
  row: number;
  ledger: () => string;
  key: string;
}

/** The home tick's claim readings, as far as the moves of each row go. */
export interface ClaimFactsHome {
  readings: { facts: ClaimFacts; }[];
  skipped: Map<number, string>;
}
