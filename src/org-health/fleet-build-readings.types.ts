import type { NodeStripFact } from "../host/node-strips-types.types.ts";
import type { boardTruthTable } from "../board/board-truth-audit.ts";
import type { TickRecordState } from "../work-tick-health/tick-record-state.types.ts";
import type { TickHealth } from "../work-tick-health/tick-reading.types.ts";
import type { ClassRepeatFact } from "../failures/class-repeat.ts";
import type { IdleRows } from "../idle-with-open-rows.types.ts";
import type { ToolAgreement, RedPr, ReviewGatedPr } from "./index.types.ts";
import type { staleWaitReading, waitWithoutReasonReading } from "./overdue-readings.ts";
import type { AutoOffFact, FleetCaptures, FleetWaiting, OverdueCandidate } from "./overdue-readings.types.ts";
import type { stateLabelReading } from "./board-truth-and-access-readings.ts";
import type { BoardTruthOffer, CopyPair, ShelvedCircle, TeamAccessFact } from "./board-truth-and-access-readings.types.ts";
import type { ClaimRefusal, PoolReading, RerunOn5xx, RerunSeen } from "./claim-and-tick-readings.types.ts";
import type { ApprovedDirtyFacts, ApprovedRequiredFacts, SessionPrOutsideFact } from "./hold-and-rerun-readings.types.ts";
import type { ReleaseFailureRead, ReleaseRuns } from "./release-run-readings.types.ts";
import type { SweepFact } from "./sweep-readings.types.ts";
import type { BoardTruthPairIo } from "./board-truth-pairs.types.ts";
import type { FlagLedger } from "../flags/flag-switch-ledger.types.ts";
import type { RepositoryFact } from "../trunk/release-behind-main.types.ts";

/** An open build incident, as `readFleetBuildIncidents` keeps it: its body was read for the line and is not kept. `createdAt` is ISO, as the API gives it. */
export type FleetBuildIncident = { number: number; title: string; createdAt: string; };

/** One OPEN row of the primary milestone. `state` is why nobody is building it (`parked`, `date-held`, `blocked by #7`, `ready, unclaimed` ...) and `owes` who owes its next move. */
export type ClockRow = { number: number, createdAt: number | null, claimed: boolean, state: string, owes: string, epic?: boolean };

/**
 * `primaries` are the milestones marked `Primary: yes` that the open rows name, `rows` the open rows of the one primary (empty unless there is exactly one), `prsClose` the row numbers open pull requests declare they close (`null`: the pull requests were not read), and `endedAt` when the last claim or pull request ended (`null`: not read).
 */
export type MilestoneClockFact = { primaries: { number: number, title: string }[], rows: ClockRow[], prsClose: number[] | null, endedAt: number | null };

/** What {@link orgHealthTick} reads and writes through. */
export type TickIo = { log: (line: string) => void; readCopies: () => CopyPair[] | null; readAutoOff: () => AutoOffFact; readRefusals: () => ClaimRefusal[] | null; boardTruthIo: BoardTruthPairIo; onBoardTruthOffers?: (count: number | null) => void; };

/** The inputs the org-health tick takes, each read by the caller or omitted, as {@link orgHealthReadings} documents them. */
export type OrgHealthFacts = {
  now: number;
  lastMergedAt: number | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  lastMergedIn?: string | null;
  work: { greenPrs: number; claimableRows: number; } | null;
  redPrs: RedPr[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  reviewGated?: ReviewGatedPr[] | null;
  refusals: Record<string, { reason: string; ticks: number; }> | null;
  drift: { behind: number; ahead: number; dirty: string[]; } | null;
  primarySince: number | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  fleet?: FleetCaptures | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  waiting?: FleetWaiting | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  copies?: CopyPair[] | null;
  overdue?: { items: OverdueCandidate[] | null; unread?: string[]; };
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  waits?: { stale: Parameters<typeof staleWaitReading>[0]["stale"]; bare: Parameters<typeof waitWithoutReasonReading>[0]["bare"]; manual: number; } | null;
  sweeps?: SweepFact;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  pools?: PoolReading[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  toolAgreement?: { result: ToolAgreement; } | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  nodeStrips?: NodeStripFact | null;
  teamAccess?: TeamAccessFact;
  autoOff?: AutoOffFact;
  stateRows?: Parameters<typeof stateLabelReading>[0]["rows"];
  idle?: IdleRows;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  shelvedCircle?: ShelvedCircle[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  releaseRuns?: ReleaseRuns | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  releaseFailures?: ReleaseFailureRead[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  fleetBuildIncident?: FleetBuildIncident[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  releaseBehind?: RepositoryFact[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  boardTruth?: Parameters<typeof boardTruthTable>[0] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  boardTruthOffers?: BoardTruthOffer[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  classRepeat?: ClassRepeatFact | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  milestoneClock?: Omit<MilestoneClockFact, "endedAt"> | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  claimRefusals?: ClaimRefusal[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  rerunsOn5xx?: RerunOn5xx[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  rerunsSeen?: RerunSeen[] | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  flagSwitches?: FlagLedger | null;
  tickRecord?: TickRecordState;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the read gives null when it was refused and the key is left out when the caller does not ask (tick-facts-and-seams.ts, "THE FACT, OR NOTHING"), so the two are kept apart
  tickHealth?: TickHealth | null;
  approvedDirty?: ApprovedDirtyFacts;
  approvedRequired?: ApprovedRequiredFacts;
  sessionPrOutside?: SessionPrOutsideFact;
};

/** The command runner `readFleetBuildIncidents` makes its `gh` call through: arguments in, the output out. */
export type FleetIncidentRunner = (commandArguments: string[]) => string;

/** An open incident, dated: its creation time in epoch ms, `NaN` when it does not parse. */
export type DatedIncident = { issue: FleetBuildIncident; openedAt: number; };

/** The inputs of the overdue incidents reading: the signal they trip, the instant, and the incidents that have stood open over the bound, oldest first. */
export type OverdueIncidentsInput = { signal: string; now: number; over: DatedIncident[]; };

/** The input of the fleet build mixed reading: the tick's instant and the open incident issues, `null` for a refused read. */
export type FleetBuildMixedInput = { now: number; incident: FleetBuildIncident[] | null; };

/** The input of the release-behind-main reading: the tick's instant and each repository's fact, `null` when the repositories could not be listed. */
export type ReleaseBehindInput = { now: number; behind: RepositoryFact[] | null; };

/** The input of the milestone clock reading: the tick's instant and the primary milestone's rows, `null` for an open-row list that was not read. */
export type MilestoneClockInput = { now: number; fact: MilestoneClockFact | null; };

/** A primary milestone, by its number and title. */
export type PrimaryMilestone = { number: number, title: string };

/** The inputs of the open-rows clock: the signal, the instant, the primary milestone and its fact. */
export type OpenRowsClockInput = { signal: string; now: number; primary: PrimaryMilestone; fact: MilestoneClockFact; };

/** The inputs of the idle clock: the open-rows inputs, the moment the idle started, and the bound in ms. */
export type IdleClockInput = OpenRowsClockInput & { since: number; bound: number; };

/** An order for the fleet's sessions, as {@link orgHealthOrders} gives it. */
export type OrgHealthOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };
