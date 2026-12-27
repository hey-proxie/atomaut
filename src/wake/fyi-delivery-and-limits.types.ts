import type { CommandRunner, LabelReading, LiveAgent, RefusalOutcome } from "./index.types.ts";
import type { DoorRun } from "../review/review-trust.ts";
import type { AccountLimit } from "../accounts/account-limit.ts";
import type { OrchestratorOneShot } from "../sessions/orchestrator-one-shot.types.ts";
import type { CeoOneShot } from "../sessions/ceo-one-shot.types.ts";
import type { ClaimRefused, SpawnClaimer, ToolchainGate } from "./pull-request-spawn-orders/spawn-seams.types.ts";
import type { ClaimedRow } from "../ticket-mode/seat-prompt/delivered-text.types.ts";
import type { ReviewerDependencies } from "./reviewer-tokens-and-checkouts.types.ts";
import type { ReleaseRequest } from "../claims/claim-stall.types.ts";

/** The host's 1-minute load average and the cores it has, as read once by whoever asks ({@link hostLoadRefusal}). */
export type HostLoad = {load: number, cores: number};

/** The order a target is placed for: the session and cause it names, the prompt typed to the receiver, and where a fallback routes it. */
export type SpawnOrder = { session: string; causeKey: string; prompt: string; cause?: string; title?: string; fallback?: string; fallbackPrompt?: string; startFresh?: boolean; };

/**
 * The tick's seams a target is placed through: the run and the environment, what it has already started, the claimer and the one-shots, and the holds a spawn asks.
 * `memory`, from {@link ReviewerDependencies}, is the memory hold both spawn paths ask -- {@link spawnMemoryGate}; `hostLoad` is the load reading the engineer spawn alone asks -- {@link hostLoadRefusal};
 * `spawned` is how many ENGINEER processes this tick has already started -- see `MAX_SPAWNS_PER_TICK`, which a reviewer start never spends (#2401); `ineligibleReason` is {@link route}'s;
 * `relane` is {@link relaneTarget}'s clock and deferral record (#3465).
 */
export type TargetDependencies = {
  run: CommandRunner; spawned: number; ineligibleReason?: LabelReading;
  relane?: { deferredSince: Map<string, number>; now: number; }; goneSeats?: ReadonlyMap<string, string>;
  env?: Record<string, string>; registerSpawn?: (role: string) => void; drained?: readonly string[];
  claimable?: (order: { causeKey: string; startFresh?: boolean; }) => string | null; claimer?: SpawnClaimer; hostLoad?: () => HostLoad;
  claimRefused?: ClaimRefused; oneShot?: OrchestratorOneShot; ceoOneShot?: CeoOneShot; toolchain?: ToolchainGate;
  accountPause: AccountLimit | null;
} & ReviewerDependencies;

/** A placed target: the label it takes, the profile it runs under, the row it claimed, and the workspace it works in. */
export type PlacedTarget = { label: string; profile?: { kind: string; model: string; effort: string; }; claimed?: ClaimedRow; workspace?: string; };

export type TargetOutcome = {
  label: string; profile?: { kind: string; model: string; effort: string; }; claimed?: ClaimedRow;
  workspace?: string; reviewer?: true; order?: { prompt: string; };
} | RefusalOutcome;

/** The pieces a spawn needs: the order, the routed refusal its own refusal is appended to, the live seats, the roster, and the tick's seams. */
export type SpawnForArguments = { order: SpawnOrder; refusal: string; live: LiveAgent[]; roster: string[]; dependencies: TargetDependencies; };

/** gate orders sent so far per claim, and the writer of the next line */
export type ClaimOrders = {counts: Map<string, number>, append: (entry: Record<string, unknown>) => void};

/**
 * `rows` is EVERY row the instance held, oldest first (#2407), and its ABSENCE is what marks a legacy line: one written before the field existed, which {@link consecutiveClean} counts for nothing. `released` (#2470, #2747) marks a line the GATE wrote when it took a claim back from a stalled, blocked, merged or gone holder: see {@link isReleaseLine}
 */
export type SpareCycle = { role: string, row: number | null, at: number, clean: boolean, why: string, rows?: number[], released?: ReleaseRequest["why"] };

/** The options of {@link targetFor}: the roles that may be spawned, and the tick's seams. */
export type TargetOptions = { roster: string[]; deps: TargetDependencies; };

/** An engineer target: the profile it runs under, and whether it is a reviewer's. */
export type EngineerTarget = { profile?: object; reviewer?: true; };

/** A seat a target may be taken from, with the profile it runs under. */
export type ProfiledSeat = { label: string; profile?: object; };

/** The stuck and the outaged sessions a tick has recorded. */
export type CappedRecord = { stuck: string[]; outaged: string[]; };

/** The order a cap is counted for: its cause key, and whether its outage is now. */
export type CappedOrder = { causeKey: string; outageNow?: boolean; };

/** An order escalated to a continuation, as the escalation reads it. */
export type EscalatedOrder = {
  session: string; prompt: string; cause?: string; causeKey: string; fallback?: string; fallbackPrompt?: string; fallbackOnlyIfAbsent?: boolean; resume?: boolean;
};

/** A claim and its number, as a continuation names them. */
export type ClaimRef = { claim: string; number: number; };

/** The fields of an order a continuation is read from. */
export type ContinuationOrder = { session: string; cause?: string; subject?: string; };

/** The roster and the claim orders a continuation is found against. */
export type ContinuationOptions = { roster: string[]; claimOrders: ClaimOrders | undefined; };

/** A continuation: the claim it is for, its number, and whether it was escalated. */
export type ContinuationClaim = { claim: string; number: number; escalated: boolean; };

/** An order for a seat that has ended, with the ids it names. */
export type EndedSeatOrder = { causeKey: string; session: string; ids?: string[]; };

/** The registry and the cycles file a spare family's instances are recorded in. */
export type SparePaths = { registry: string; cycles: string; };

/** The options of the verdict reader: the door's runner and the reviewers' state directory. */
export type VerdictReaderOptions = { doorRun?: DoorRun; dir?: string; };
