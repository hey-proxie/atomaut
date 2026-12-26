import type { DecideInput } from "../tick/tick-decisions-and-flags/decide-orders.types.ts";
import type { readAgents } from "../../agents/herdr-agents.ts";
import type { readFleetCaptures } from "./fleet-and-idle-facts.ts";
import type { liftedWaits, releaseHoldViaModule, waitStanding, waitTickFacts } from "./wait-reads-and-hold-lifts.ts";
import type { exactMilestoneClock, readMilestoneMoves } from "./milestone-clock.ts";
import type { milestoneClockFact } from "./milestone-clock-rows.ts";
import type { ioSeamsOf } from "./tick-facts-and-seams.ts";
import type { SweepFact } from "../../org-health/sweep-readings.types.ts";
import type { BoardTruthInput } from "./board-truth-step.types.ts";
import type { boardTruthAudit } from "../../board/board-truth-audit.ts";

/** Every seam `ioSeamsOf` gives `orgHealthNow` after its defaults are applied. */
export type HealthSeams = ReturnType<typeof ioSeamsOf>;

/** `orgHealthNow`'s seams for a test or the gate: each read or write this tick makes, which a caller that does not ask leaves OMITTED or `undefined`. */
export type OrgHealthIo = {
  now?: number; lastMergedAt?: () => number | { at: number; repo: string; } | null; readCaptures?: (now: number) => ReturnType<typeof readFleetCaptures>;
  log?: (line: string) => void; readCopies?: () => null; readRefusals?: () => import("../../org-health/claim-and-tick-readings.types.ts").ClaimRefusal[] | null; readLabJobs?: () => string[] | null; readWaits?: typeof waitTickFacts;
  release?: typeof releaseHoldViaModule; readHolderAgents?: typeof readAgents; readToolAgreement?: typeof import("../../org-health/board-truth-and-access-readings.ts").readToolAgreement; readNodeStrips?: typeof import("../../host/node-strips-types.ts").readNodeStrips;
  readMilestoneMoves?: typeof readMilestoneMoves;
  /** a11ign#5681: the board offers this tick made, handed to the canary (`orgHealthTick`); OMITTED is "does not ask" */
  onBoardTruthOffers?: (count: number | null) => void;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- gh refuses the release-run read as null (readReleaseRuns, org-health/release-run-readings.ts:88, called in org-health.ts:121), and undefined is a seam the caller does not name (the noRead default in tick-facts-and-seams.ts:62)
  readReleaseRuns?: () => import("../../org-health/release-run-readings.types.ts").ReleaseRuns | null | undefined;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- release-failure-alarm.test.ts passes null for an unread list, which `releaseFailureReadings` reads (org-health/sweep-readings.ts), and undefined is a seam the caller does not name (the noRead default).
  readReleaseFailures?: () => import("../../org-health/release-run-readings.types.ts").ReleaseFailureRead[] | null | undefined;
  raiseReleaseIncidents?: (reads: import("../../org-health/release-run-readings.types.ts").ReleaseFailureRead[]) => void;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- gh refuses the fleet-build issue read as null (readFleetBuildIncidents, org-health/fleet-build-readings.ts:30), and undefined is a seam the caller does not name (the noRead default in tick-facts-and-seams.ts:62)
  readFleetBuildIncident?: () => import("../../org-health/fleet-build-readings.types.ts").FleetBuildIncident[] | null | undefined;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the release-behind read gives null when it is refused (releaseBehindNow, work-gate/reads/read-memo-and-exit/release-behind-reads.ts:20), and undefined is a seam the caller does not name (the noRead default in tick-facts-and-seams.ts:62)
  readReleaseBehind?: () => import("../../trunk/release-behind-main.types.ts").RepositoryFact[] | null | undefined;
  readClassRepeat?: () => import("../../failures/class-repeat-program.ts").ClassRepeatFact | undefined;
  teamAccess?: () => import("../../org-health/board-truth-and-access-readings.types.ts").TeamAccessFact | undefined;
  readBoardTruth?: (input: BoardTruthInput) => ReturnType<typeof boardTruthAudit> | undefined;
  /** agent-org#1135: the flags the code ships against the declarations; OMITTED is "does not ask", so only the live gate (`work-gate.ts`) reads the project's files */
  readFlagSwitches?: () => import("../../flags/flag-switch-ledger.types.ts").FlagLedger | undefined;
  /** agent-org#1208: the tick's own record state; OMITTED is "does not ask", so only the live gate (`work-gate.ts`) reads it */
  readTickRecord?: () => import("../../work-tick-health/tick-record-state.types.ts").TickRecordState | undefined;
  /** agent-org#1208: the tick wall p50/p95 and the `tick-overran` wakes per day; `null` is a refused read, OMITTED is "does not ask" */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- tickHealthNow gives null when its cost reading is refused (work-gate/tick-health-reading.ts:15), and undefined is a seam the caller does not name (the noRead default in tick-facts-and-seams.ts:72)
  readTickHealth?: () => import("../../work-tick-health/tick-reading.types.ts").TickHealth | null | undefined;
  /** agent-org#1418: each declared repository's last whole read; OMITTED is "does not ask", and only the live gate (`work-gate.ts`) asks, on a webhook host */
  readSweeps?: () => SweepFact | undefined;
  /** agent-org#1667: the named classed-OUTSIDE pull requests for the `session-pr-classed-outside` reading; OMITTED is "does not ask", and only the live gate (`work-gate.ts`) hands it over */
  readSessionPrOutside?: () => import("../../org-health/hold-and-rerun-readings.types.ts").SessionPrOutsideFact | undefined;
};

/** The tick's raw reads and decisions that `orgHealthNow` turns into its orders. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the gate hands the claimed rows comments from GitHub, and null is a refused read (readClaimedRowComments, work-gate/reads.ts:300-306, via claimedCommentsForClock), while undefined is a caller that does not ask (the org-health.ts:98 contract, which the tests use)
export type OrgHealthTickInput = { prsRead: any[] | null; keyedPrsRead?: any[]; readyRead: any[] | null; openRowsRead: any[] | null; claimedComments?: any[] | null; decideArgs: DecideInput; decided: any[]; held?: HeldOrder[]; pools?: import("../../org-health/claim-and-tick-readings.types.ts").PoolReading[]; };

/** An order the gate withheld this tick, by the subject it names. */
export type HeldOrder = { subject: string; };

/** The landed facts' readings: the reads, the decision's args, and the waits' standing. */
export type LandedFactsSeams = Readonly<{
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the same GitHub read as OrgHealthTickInput.claimedComments: null when refused (readClaimedRowComments), undefined when the caller does not ask
  prs: any[]; prsRead: any[] | null; readyRead: any[] | null; openRowsRead: any[] | null; claimedComments: any[] | null | undefined; decideArgs: DecideInput; decided: any[];
  held: HeldOrder[] | undefined; holdStands: HoldStandsCheck | undefined; stale: import("../../holds/wait-condition.types.ts").StaleWait[];
  required: any; claimFacts: any; readHolderAgents: typeof readAgents; now: number; primaryDrift: any; claimRefusals: any;
}>;

/** Whether a hold still excuses a pull request. */
export type HoldStandsCheck = (pr: any) => boolean;

/** The rows' facts' readings: the row reads, the waits and the shelving list. */
export type RowsFactsSeams = Readonly<Pick<HealthSeams, "readCaptures" | "readLabJobs" | "now"> & {
  prsRead: any[] | null; keyedPrsRead: any[]; readyRead: any[] | null; openRowsRead: any[] | null;
  pools: import("../../org-health/claim-and-tick-readings.types.ts").PoolReading[] | undefined; waits: ReturnType<typeof liftedWaits>;
  shelved: Map<number, string> | null; milestoneClock: ReturnType<typeof milestoneClockFact> | undefined;
}>;

/** The access reads and the two release readings `accessFactsOf` turns into facts. */
export type AccessFactsSeams = Readonly<Pick<HealthSeams, "readToolAgreement" | "readNodeStrips" | "readFleetBuildIncident" | "readReleaseBehind" | "readClassRepeat"> & {
  releaseRuns: ReturnType<NonNullable<HealthSeams["readReleaseRuns"]>>; releaseFailures: ReturnType<NonNullable<HealthSeams["readReleaseFailures"]>>;
}>;

/** The gate's reads and the rows and waits `gateFactsOf` folds into its facts. */
export type GateFactsSeams = Readonly<Pick<HealthSeams, "teamAccess" | "readFlagSwitches" | "readTickRecord" | "readSweeps" | "readTickHealth" | "readSessionPrOutside" | "readBoardTruth"> & {
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the same GitHub read as OrgHealthTickInput.claimedComments: null when refused (readClaimedRowComments), undefined when the caller does not ask
  openRowsRead: any[] | null; claimedComments: any[] | null | undefined; waits: ReturnType<typeof liftedWaits>; now: number;
}>;

/** The ledger's seams `tickIoOf` hands to `orgHealthTick`, as the caller gave them. */
export type TickIoSeams = Readonly<Pick<HealthSeams, "log" | "readCopies" | "readRefusals" | "onBoardTruthOffers">>;

/** The readings, the waits and the rows `ordersOf` turns into the tick's orders. */
export type OrdersSeams = Readonly<{
  readings: ReturnType<typeof exactMilestoneClock>; stale: import("../../holds/wait-condition.types.ts").StaleWait[]; waits: ReturnType<typeof liftedWaits>;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the same GitHub read as OrgHealthTickInput.claimedComments: null when refused (readClaimedRowComments), undefined when the caller does not ask
  openRowsRead: any[] | null; claimedComments: any[] | null | undefined; prsRead: any[] | null; keyedPrsRead: any[]; now: number;
}>;

/** The inputs of `factsOfTick`: the tick's raw reads, its seams and the facts it has already made. */
export type TickFactsInput = OrgHealthTickInput & HealthSeams & {
  keyedPrsRead: NonNullable<OrgHealthTickInput["keyedPrsRead"]>; waits: ReturnType<typeof liftedWaits>; holdStands: ReturnType<typeof waitStanding>["holdStands"]; stale: ReturnType<typeof waitStanding>["stale"];
  shelved: Map<number, string> | null; milestoneClock: ReturnType<typeof milestoneClockFact> | undefined;
  releases: { releaseRuns: ReturnType<NonNullable<HealthSeams["readReleaseRuns"]>>; releaseFailures: ReturnType<NonNullable<HealthSeams["readReleaseFailures"]>>; };
};

/** A last-merge read: a bare time, or the time with the repository it was in. */
export type LastMergeRead = number | { at: number; repo: string; } | null;

/** The last merge as the facts carry it: its time and the repository it was in, `null` when unknown. */
export type LastMergeFact = { lastMergedAt: number | null; lastMergedIn: string | null; };

/** An order the gate decided this tick, with its cause and the key it was made on. */
export type DecidedOrder = { cause: string; subject: string; causeKey?: string; };

/** The options of `workThatCouldLand`: whether a hold still stands, and the waits that stand although their condition is true. */
export type WorkLandOptions = { holdStands?: HoldStandsCheck; stale: import("../../holds/wait-condition.types.ts").StaleWait[]; };

/** What could land: the green pull requests and the claimable Ready rows. */
export type WorkThatCouldLand = { greenPrs: number; claimableRows: number; };

/** The tool agreement fact: the clock and the result, `null` when the read was refused. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- null is a refused read (readToolAgreement catch, org-health/board-truth-and-access-readings.ts:281-282), undefined is a tool that says it did not ask (line 280) or a seam the caller does not name (the noRead default)
export type ToolAgreementFact = { toolAgreement?: { now: number; result: any; } | null; };
