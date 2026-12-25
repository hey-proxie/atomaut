/**
 * The tick's seams with their defaults, the facts they feed, and the orders the tick assembles from its readings (`ordersOfTick`).
 */
import { REPO_CHECKOUT, webhookMode } from "../reads.ts";
import { MAX_ROW_ORDERS_PER_TICK, scopesOf, labelsOf, sessionOf } from "../vocabulary.ts";
import { defaultRun, repoNow } from "../reads/read-memo-and-exit.ts";
import { shouldBeMerging } from "../causes/pr-checks.ts";
import { dispatchedLabJobsOrSay } from "../tick/tick-decisions-and-flags.ts";
import { redPrFacts } from "../tick.ts";
import { partitionUnclaimed } from "../causes/rows-claims.ts";
import { redSinceOf } from "../../org-health/overdue-readings.ts";
import { READY_LABEL } from "../../claims/claim-labels.ts";
import { readAgents } from "../../agents/herdr-agents.ts";
import { boardTruthAudit } from "../../board/board-truth-audit.ts";
import { readLatestMerge, primaryStandingSince, readTeamAccess } from "../../org-health/sweep-readings.ts";
import type { SweepFact } from "../../org-health/sweep-readings.types.ts";
import { orgHealthTick } from "../../org-health/fleet-build-readings.ts";
import { holdersOf } from "../../pulls/pr-hold-state.ts";
import { withoutHold } from "../../pulls/red-pr.ts";
import { subjectRef } from "../../review/review-attribution.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { splitHeldOnSatisfied, heldOnSatisfiedOrders, umbrellaEdgeOrders } from "../held-on-satisfied-orders.ts";
import { reviewGateOf } from "../pr-orders/pr-gate-readings.ts";
import { reviewHeadsOf } from "../pr-orders.ts";
import { claimedScopesOf, scopeAddedReadings, scopeAddedOrders } from "../scope-added-orders.ts";
import { idleHoldIncidents, idleHoldOrders } from "../idle-hold-incidents.ts";
import { GRAPHQL_SWEEP_MINUTES, OTHER_SCOPES_MEMORY, readOtherScopesMemory } from "../pacing.ts";
import { stateEntryPath } from "../../host/host-config.ts";
import { mergeRepositories } from "./tick-read-scope.ts";
import { type BoardTruthInput, boardTruthFact } from "./board-truth-step.ts";
import { exactMilestoneClock, readMilestoneMoves } from "./milestone-clock.ts";
import { milestoneClockFact } from "./milestone-clock-rows.ts";
import { overdueFacts, holdersForClock } from "./outcome-clock-facts.ts";
import { staleWaitOrders, liftedWaits, releaseHoldViaModule, waitStanding, waitTickFacts } from "./wait-reads-and-hold-lifts.ts";
import { readFleetCaptures, fleetWaitingFacts, shelvingListOf, idleFact, shelvedCircleFact } from "./fleet-and-idle-facts.ts";

/** `orgHealthNow`'s seams for a test or the gate: each read or write this tick makes, which a caller that does not ask leaves OMITTED or `undefined`. */
export type OrgHealthIo = {
  now?: number; lastMergedAt?: () => number | { at: number; repo: string; } | null; readCaptures?: (now: number) => ReturnType<typeof readFleetCaptures>;
  log?: (line: string) => void; readCopies?: () => null; readRefusals?: () => import("../../org-health/claim-and-tick-readings.types.ts").ClaimRefusal[] | null; readLabJobs?: () => string[] | null; readWaits?: typeof waitTickFacts;
  release?: typeof releaseHoldViaModule; readHolderAgents?: typeof readAgents; readToolAgreement?: typeof import("../../org-health/board-truth-and-access-readings.ts").readToolAgreement; readNodeStrips?: typeof import("../../host/node-strips-types.ts").readNodeStrips;
  readMilestoneMoves?: typeof readMilestoneMoves;
  /** a11ign#5681: the board offers this tick made, handed to the canary (`orgHealthTick`); OMITTED is "does not ask" */
  onBoardTruthOffers?: (count: number | null) => void;
  readReleaseRuns?: () => import("../../org-health/release-run-readings.types.ts").ReleaseRuns | null | undefined;
  readReleaseFailures?: () => import("../../org-health/release-run-readings.types.ts").ReleaseFailureRead[] | null | undefined;
  raiseReleaseIncidents?: (reads: import("../../org-health/release-run-readings.types.ts").ReleaseFailureRead[]) => void;
  readFleetBuildIncident?: () => import("../../org-health/fleet-build-readings.types.ts").FleetBuildIncident[] | null | undefined;
  readReleaseBehind?: () => import("../../trunk/release-behind-main.ts").RepoFact[] | null | undefined;
  readClassRepeat?: () => import("../../failures/class-repeat.ts").ClassRepeatFact | null | undefined;
  teamAccess?: () => import("../../org-health/board-truth-and-access-readings.types.ts").TeamAccessFact | undefined;
  readBoardTruth?: (input: BoardTruthInput) => ReturnType<typeof boardTruthAudit> | null | undefined;
  /** agent-org#1135: the flags the code ships against the declarations; OMITTED is "does not ask", so only the live gate (`work-gate.ts`) reads the project's files */
  readFlagSwitches?: () => import("../../flags/flag-switch-ledger.types.ts").FlagLedger | null | undefined;
  /** agent-org#1208: the tick's own record state; OMITTED is "does not ask", so only the live gate (`work-gate.ts`) reads it */
  readTickRecord?: () => import("../../work-tick-health/tick-record-state.types.ts").TickRecordState | undefined;
  /** agent-org#1208: the tick wall p50/p95 and the `tick-overran` wakes per day; `null` is a refused read, OMITTED is "does not ask" */
  readTickHealth?: () => import("../../work-tick-health/tick-reading.types.ts").TickHealth | null | undefined;
  /** agent-org#1418: each declared repository's last whole read; OMITTED is "does not ask", and only the live gate (`work-gate.ts`) asks, on a webhook host */
  readSweeps?: () => SweepFact | undefined;
  /** agent-org#1667: the named classed-OUTSIDE pull requests for the `session-pr-classed-outside` reading; OMITTED is "does not ask", and only the live gate (`work-gate.ts`) hands it over */
  readSessionPrOutside?: () => import("../../org-health/hold-and-rerun-readings.types.ts").SessionPrOutsideFact | undefined;
};

/**
 * The tick's seams with their defaults applied: every reader the io did not name falls to the real one, except the exact-start
 * read, which is the real one exactly when the merge read is real (#4295).
 *
 * @param io the tick's injected readers, as the caller gave them
 */
export function ioSeamsOf(io: OrgHealthIo) {
  const { now = Date.now(), lastMergedAt = () => readLatestMerge(defaultRun, mergeRepositories()), readCaptures = capturesReadAt, log, readCopies, readRefusals, onBoardTruthOffers,
    readLabJobs = dispatchedLabJobsOrSay, readWaits = waitTickFacts, release, readHolderAgents = readAgents, readSessionPrOutside,
    readMilestoneMoves: readMoves = io.lastMergedAt === undefined ? readMilestoneMoves : undefined } = io;
  return { now, lastMergedAt, readCaptures, log, readCopies, readRefusals, onBoardTruthOffers, readLabJobs, readWaits, release, readHolderAgents, readSessionPrOutside, readMoves, ...accessSeamsOf(io), ...gateSeamsOf(io) };
}

/**
 * The real captures read at an instant, the default for `readCaptures`.
 * @param at the instant to read the fleet's captures at
 */
const capturesReadAt = (at: number) => readFleetCaptures({ now: at });

/**
 * The access and release readers with their defaults applied: the seam half `ioSeamsOf` spreads into the tick's seams.
 *
 * @param io the tick's injected readers, as the caller gave them
 */
function accessSeamsOf(io: OrgHealthIo) {
  const { readToolAgreement = noRead, readNodeStrips = noRead, readReleaseRuns = noRead, readReleaseFailures = noRead, raiseReleaseIncidents = noRead, readFleetBuildIncident = noRead, readReleaseBehind = noRead } = io;
  return { readToolAgreement, readNodeStrips, readReleaseRuns, readReleaseFailures, raiseReleaseIncidents, readFleetBuildIncident, readReleaseBehind };
}

/**
 * The gate readers with their defaults applied: the seam half `ioSeamsOf` spreads into the tick's seams.
 *
 * @param io the tick's injected readers, as the caller gave them
 */
function gateSeamsOf(io: OrgHealthIo) {
  const { readClassRepeat = noRead, teamAccess = teamAccessRead, readBoardTruth = noRead, readFlagSwitches = noRead, readTickRecord = noRead, readTickHealth = noRead, readSweeps = noRead } = io;
  return { readClassRepeat, teamAccess, readBoardTruth, readFlagSwitches, readTickRecord, readTickHealth, readSweeps };
}

/** The seam readers that ask nothing: the default for every reader the io did not name (#3533 and friends). */
const noRead = () => undefined;

/** The real team-level read, the default for `teamAccess` (#3634). */
const teamAccessRead = () => readTeamAccess(defaultRun);

/** Every seam {@link ioSeamsOf} gives `orgHealthNow` after its defaults are applied. */
type HealthSeams = ReturnType<typeof ioSeamsOf>;

/** The landed facts' readings: the reads, the decision's args, and the waits' standing. */
type LandedFactsSeams = Readonly<{
  prs: any[]; prsRead: any[] | null; readyRead: any[] | null; openRowsRead: any[] | null; claimedComments: any[] | null | undefined; decideArgs: any; decided: any[];
  held: { subject: string; }[] | undefined; holdStands: ((pr: any) => boolean) | undefined; stale: import("../../holds/wait-condition.types.ts").StaleWait[];
  required: any; claimFacts: any; readHolderAgents: typeof readAgents; now: number; primaryDrift: any; claimRefusals: any;
}>;

/** The rows' facts' readings: the row reads, the waits and the shelving list. */
type RowsFactsSeams = Readonly<Pick<HealthSeams, "readCaptures" | "readLabJobs" | "now"> & {
  prsRead: any[] | null; keyedPrsRead: any[]; readyRead: any[] | null; openRowsRead: any[] | null;
  pools: import("../../org-health/claim-and-tick-readings.types.ts").PoolReading[] | undefined; waits: ReturnType<typeof liftedWaits>;
  shelved: Map<number, string> | null; milestoneClock: ReturnType<typeof milestoneClockFact> | undefined;
}>;

/** The access reads and the two release readings `accessFactsOf` turns into facts. */
type AccessFactsSeams = Readonly<Pick<HealthSeams, "readToolAgreement" | "readNodeStrips" | "readFleetBuildIncident" | "readReleaseBehind" | "readClassRepeat"> & {
  releaseRuns: ReturnType<NonNullable<HealthSeams["readReleaseRuns"]>>; releaseFailures: ReturnType<NonNullable<HealthSeams["readReleaseFailures"]>>;
}>;

/** The gate's reads and the rows and waits `gateFactsOf` folds into its facts. */
type GateFactsSeams = Readonly<Pick<HealthSeams, "teamAccess" | "readFlagSwitches" | "readTickRecord" | "readSweeps" | "readTickHealth" | "readSessionPrOutside" | "readBoardTruth"> & {
  openRowsRead: any[] | null; claimedComments: any[] | null | undefined; waits: ReturnType<typeof liftedWaits>; now: number;
}>;

/** The ledger's seams `tickIoOf` hands to `orgHealthTick`, as the caller gave them. */
type TickIoSeams = Readonly<Pick<HealthSeams, "log" | "readCopies" | "readRefusals" | "onBoardTruthOffers">>;

/** The readings, the waits and the rows `ordersOf` turns into the tick's orders. */
type OrdersSeams = Readonly<{
  readings: ReturnType<typeof exactMilestoneClock>; stale: import("../../holds/wait-condition.types.ts").StaleWait[]; waits: ReturnType<typeof liftedWaits>;
  openRowsRead: any[] | null; claimedComments: any[] | null | undefined; prsRead: any[] | null; keyedPrsRead: any[]; now: number;
}>;

/**
 * agent-org#1418: each declared repository's last WHOLE read, as the webhook gate stamps it in `other-scopes-memory.json`. A poll host stamps nothing, so
 * there is no sweep it could be late on and nothing is asked (`undefined`); a missing stamp is kept as missing, which `sweepOverdueReading` says is unknown.
 */
export function readSweepFact(): SweepFact | undefined {
  if (!webhookMode()) return undefined;
  const memory = readOtherScopesMemory(stateEntryPath(OTHER_SCOPES_MEMORY));
  const repos = scopesOf([homeProjectDeclaration()]).map((scope) => ({ name: scope.code?.repo ?? scope.tracker?.repo ?? (scope.key || "the home repository"), readAtMs: memory[scope.key] }));
  return { sweepMinutes: GRAPHQL_SWEEP_MINUTES, repos };
}

export type OrgHealthTickInput = { prsRead: any[] | null; keyedPrsRead?: any[]; readyRead: any[] | null; openRowsRead: any[] | null; claimedComments?: any[] | null; decideArgs: any; decided: any[]; held?: { subject: string; }[]; pools?: import("../../org-health/claim-and-tick-readings.types.ts").PoolReading[]; };

type TickFactsInput = OrgHealthTickInput & HealthSeams & {
  keyedPrsRead: NonNullable<OrgHealthTickInput["keyedPrsRead"]>; waits: ReturnType<typeof liftedWaits>; holdStands: ReturnType<typeof waitStanding>["holdStands"]; stale: ReturnType<typeof waitStanding>["stale"];
  shelved: Map<number, string> | null; milestoneClock: ReturnType<typeof milestoneClockFact> | undefined;
  releases: { releaseRuns: ReturnType<NonNullable<HealthSeams["readReleaseRuns"]>>; releaseFailures: ReturnType<NonNullable<HealthSeams["readReleaseFailures"]>>; };
};

/**
 * `orgHealthNow`'s body, in the order it always made its reads: the waits, the shelving list, the milestone clock, the release reads, the facts, the proxy's readings, the exact milestone start, then the orders.
 * @param tick the tick's raw reads and decisions
 * @param seams the seams `ioSeamsOf` gives
 */
export function ordersOfTick(tick: OrgHealthTickInput, seams: HealthSeams) {
  const keyedPrsRead = tick.keyedPrsRead === undefined ? [] : tick.keyedPrsRead;
  const standing = readStandingWaits(tick, keyedPrsRead, seams);
  const shelved = tick.prsRead === null || tick.readyRead === null ? null : shelvingListOf(tick.decideArgs);
  const milestoneClock = tick.openRowsRead === undefined ? undefined : milestoneClockFact({ openRowsRead: tick.openRowsRead, prsRead: tick.prsRead, keyedPrsRead, now: seams.now, declaration: homeProjectDeclaration() });
  const releases = readReleaseState(seams);
  const facts = factsOfTick({ ...tick, ...seams, keyedPrsRead, ...standing, shelved, milestoneClock, releases });
  const readings = exactMilestoneClock({ orders: orgHealthTick(facts, tickIoOf(seams)), fact: milestoneClock, now: seams.now, merge: facts, readMoves: seams.readMoves, log: seams.log });
  return ordersOf({ readings, stale: standing.stale, waits: standing.waits, openRowsRead: tick.openRowsRead, claimedComments: tick.claimedComments, prsRead: tick.prsRead, keyedPrsRead, now: seams.now });
}

/**
 * The ledger's seams, each handed over only when the caller named it (#5157: the host's ledger stays the host's otherwise).
 * The ledger is the host's unless a caller hands over its own, so a busy host cannot trip a test that passes one.
 *
 * @param seams the ledger's seams, as the caller gave them
 */
function tickIoOf(seams: TickIoSeams) {
  const { log, readCopies, readRefusals, onBoardTruthOffers } = seams;
  return { ...(log && { log }), ...(readCopies && { readCopies }), ...(readRefusals && { readRefusals }), ...(onBoardTruthOffers && { onBoardTruthOffers }) };
}

/**
 * The tick's orders: the readings, the stale waits' orders, the held-on-satisfied ones, the umbrella edge, the scopes added
 * and the idle holds. PURE.
 *
 * @param seams the readings, the waits and the rows
 */
function ordersOf(seams: OrdersSeams) {
  const { readings, stale, waits, openRowsRead, claimedComments, prsRead, keyedPrsRead, now } = seams;
  const { held: heldOnSatisfied, rest } = splitHeldOnSatisfied(stale);
  const cap = { limit: MAX_ROW_ORDERS_PER_TICK };
  return [...readings, ...staleWaitOrders(rest), ...heldOnSatisfiedOrders(heldOnSatisfied, cap), ...umbrellaEdgeOrders(waits?.umbrella ?? [], cap),
    ...scopeAddedOrders(scopeAddedReadings({ claimed: claimedScopesOf({ openRows: openRowsRead, claimedComments, holderOf: sessionOf }) }), cap),
    ...idleHoldOrders(idleHoldIncidents({ prs: prsRead === null ? null : [...prsRead, ...keyedPrsRead], facts: waits?.facts ?? null, now, repo: repoNow() }), cap)];
}

function readStandingWaits(tick: OrgHealthTickInput, keyedPrsRead: NonNullable<OrgHealthTickInput["keyedPrsRead"]>, seams: HealthSeams) {
  const waits = liftedWaits(seams.readWaits({ prsRead: tick.prsRead === null ? null : [...tick.prsRead, ...keyedPrsRead], openRowsRead: tick.openRowsRead, now: seams.now }), { now: seams.now, release: seams.release });
  return { waits, ...waitStanding(waits, seams.now) };
}

function readReleaseState({ readReleaseRuns, readReleaseFailures, raiseReleaseIncidents }: HealthSeams) {
  const releaseRuns = readReleaseRuns();
  const releaseFailures = readReleaseFailures();
  if (Array.isArray(releaseFailures)) raiseReleaseIncidents(releaseFailures);
  return { releaseRuns, releaseFailures };
}

function factsOfTick(inputs: TickFactsInput) {
  return {
    now: inputs.now,
    ...lastMerge(inputs.lastMergedAt()),
    ...landedFactsOf({ prs: inputs.decideArgs.prs, prsRead: inputs.prsRead, readyRead: inputs.readyRead, openRowsRead: inputs.openRowsRead, claimedComments: inputs.claimedComments, decideArgs: inputs.decideArgs, decided: inputs.decided, held: inputs.held, holdStands: inputs.holdStands, stale: inputs.stale, required: inputs.decideArgs.required, claimFacts: inputs.decideArgs.claimFacts, readHolderAgents: inputs.readHolderAgents, now: inputs.now, primaryDrift: inputs.decideArgs.primaryDrift, claimRefusals: inputs.decideArgs.claimRefusals }),
    ...rowsFactsOf({ prsRead: inputs.prsRead, keyedPrsRead: inputs.keyedPrsRead, readyRead: inputs.readyRead, openRowsRead: inputs.openRowsRead, pools: inputs.pools, waits: inputs.waits, now: inputs.now, readCaptures: inputs.readCaptures, readLabJobs: inputs.readLabJobs, shelved: inputs.shelved, milestoneClock: inputs.milestoneClock }),
    ...accessFactsOf({ readToolAgreement: inputs.readToolAgreement, readNodeStrips: inputs.readNodeStrips, releaseRuns: inputs.releases.releaseRuns, releaseFailures: inputs.releases.releaseFailures, readFleetBuildIncident: inputs.readFleetBuildIncident, readReleaseBehind: inputs.readReleaseBehind, readClassRepeat: inputs.readClassRepeat }),
    ...gateFactsOf({ teamAccess: inputs.teamAccess, readFlagSwitches: inputs.readFlagSwitches, readTickRecord: inputs.readTickRecord, readSweeps: inputs.readSweeps, readTickHealth: inputs.readTickHealth, readSessionPrOutside: inputs.readSessionPrOutside, readBoardTruth: inputs.readBoardTruth, openRowsRead: inputs.openRowsRead, claimedComments: inputs.claimedComments, waits: inputs.waits, now: inputs.now }),
  };
}

/**
 * The facts a last-merge read becomes: a bare time (what a caller that names no repository hands back) or `{ at, repo }`.
 * @param read the last-merge read: a bare time, `{ at, repo }`, or `null`
 */
const lastMerge = (read: number | { at: number; repo: string; } | null): { lastMergedAt: number | null; lastMergedIn: string | null; } => (read !== null && typeof read === "object" ? { lastMergedAt: read.at, lastMergedIn: read.repo } : { lastMergedAt: read, lastMergedIn: null });

/**
 * The landed facts: what could land (#2996), the red PRs, the review-gated ones, the overdue rows, the claim refusals, the
 * primary drift and when it has stood since. PURE.
 *
 * @param seams the reads, the decision's args, and the waits' standing
 */
function landedFactsOf(seams: LandedFactsSeams) {
  const { prs, prsRead, readyRead, decideArgs, decided, held, holdStands, stale } = seams;
  return {
    work: prsRead !== null && readyRead !== null ? workThatCouldLand(decideArgs, { holdStands, stale }) : null,
    redPrs: prsRead === null ? null : redPrFacts(withoutHeld(prs, held), decided, { holdStands }),
    reviewGated: prsRead === null ? null : reviewGatedFacts(withoutHeld(prs, held), decided, seams.required),
    overdue: overdueFacts({ prsRead, openRowsRead: seams.openRowsRead, claimedComments: seams.claimedComments, required: seams.required, now: seams.now, holders: holdersForClock({ openRowsRead: seams.openRowsRead, claimFacts: seams.claimFacts, now: seams.now, readHolderAgents: seams.readHolderAgents }) }),
    refusals: seams.claimRefusals ?? null,
    drift: seams.primaryDrift ?? null,
    primarySince: primaryStandingSince(seams.primaryDrift ?? null, { root: REPO_CHECKOUT }),
  };
}

/**
 * The rows' facts: the fleet's captures and waits, the waits themselves, the rows this tick already read, the idle and
 * shelved-circle facts, the milestone clock and the pools. PURE.
 *
 * @param seams the row reads, the waits and the shelving list
 */
function rowsFactsOf(seams: RowsFactsSeams) {
  const { prsRead, keyedPrsRead, readyRead, openRowsRead, pools, waits, now, readCaptures, readLabJobs, shelved, milestoneClock } = seams;
  return {
    fleet: readCaptures(now), waiting: fleetWaitingFacts(openRowsRead, readLabJobs()),
    waits,
    ...(openRowsRead !== undefined && { stateRows: openRowsRead }),
    ...(openRowsRead !== undefined && { idle: idleFact({ openRowsRead, prsRead, readyRead, shelved, now }) }),
    ...(openRowsRead !== undefined && { shelvedCircle: shelvedCircleFact({ openRowsRead, prsRead, keyedPrsRead, shelved }) }),
    ...(milestoneClock !== undefined && { milestoneClock }),
    ...(pools !== undefined && { pools: pools.length > 0 ? pools : null }),
  };
}

/**
 * The access and release facts: the tool agreement, the node strips, the release runs and their failures, the fleet build
 * incident, the release behind and the class repeat. PURE.
 *
 * @param seams the access reads and the two release readings
 */
function accessFactsOf(seams: AccessFactsSeams) {
  return {
    ...toolAgreementFact(seams.readToolAgreement()),
    ...factOrNothing("nodeStrips", seams.readNodeStrips()),
    ...factOrNothing("releaseRuns", seams.releaseRuns),
    ...(seams.releaseFailures !== undefined && { releaseFailures: seams.releaseFailures }),
    ...factOrNothing("fleetBuildIncident", seams.readFleetBuildIncident()),
    ...factOrNothing("releaseBehind", seams.readReleaseBehind()),
    ...factOrNothing("classRepeat", seams.readClassRepeat()),
  };
}

/**
 * The gate's facts: the team access, the flag switches, the tick record and health, the sweeps, the session PRs classed
 * outside, and the board-truth audit (#4045). PURE.
 *
 * @param seams the gate's reads, the rows and the waits
 */
function gateFactsOf(seams: GateFactsSeams) {
  return {
    ...factOrNothing("teamAccess", seams.teamAccess()),
    ...factOrNothing("flagSwitches", seams.readFlagSwitches()),
    ...factOrNothing("tickRecord", seams.readTickRecord()),
    ...factOrNothing("sweeps", seams.readSweeps()),
    ...factOrNothing("tickHealth", seams.readTickHealth()),
    ...(seams.readSessionPrOutside && { sessionPrOutside: seams.readSessionPrOutside() }),
    ...boardTruthFact({ openRowsRead: seams.openRowsRead, claimedComments: seams.claimedComments, waitFacts: seams.waits?.facts ?? null, now: seams.now }, seams.readBoardTruth),
  };
}

/**
 * agent-org#1538: THE RED PULL REQUESTS WHOSE CHECKS ASK FOR A REVIEW (`Cleared-by: review`), each with whether a reviewer is already ordered at its
 * CURRENT head: an order for the subject whose key is the one `draftOrder` gives this head (`reviewHeadsOf`, the patch id when it is known). An order
 * keyed on an older head does not count, so a pull request that moved since its reviewer was ordered is listed until a reviewer is ordered again.
 * `review-gated-unasked` reads this: a review-gated red with no reviewer order is the gate failing to ask the one seat that clears it.
 * `reviewGateOf` is the gate's own reading, so a PR the gate would route as a code failure is never listed here.
 * @param prs the open pull requests
 * @param decided the orders decided this tick, before any hold
 * @param required the checks the gate requires, `null` when unknown
 */
export function reviewGatedFacts(prs: any[], decided: { cause: string; subject: string; causeKey?: string; }[], required: string[] | null) {
  return prs.filter((pr) => reviewGateOf(pr, required) === "review").map((pr) => {
    const subject = `pr-${subjectRef(pr.repoKey, pr.number)}`;
    const key = reviewHeadsOf(pr, String(pr.headRefOid), "settled").key;
    return {
      number: pr.number,
      redSince: redSinceOf(pr),
      reviewerOrdered: decided.some((order) => order.cause === "draft-awaiting-verdict" && order.subject === subject && String(order.causeKey ?? "").split("/").pop() === key),
    };
  });
}

/**
 * #3731: THE PULL REQUESTS THE GATE IS NOT WAKING ANYONE FOR. A held order names its pull request by the subject `redPrFacts` also keys on, so the one spelling excludes it.
 * @param prs the open pull requests
 * @param held the orders the gate withheld this tick, `undefined` when it held none
 */
function withoutHeld(prs: any[], held: { subject: string; }[] | undefined) {
  if (held === undefined || held.length === 0) return prs;
  const subjects = new Set(held.map((h) => h.subject));
  return prs.filter((pr) => !subjects.has(`pr-${subjectRef(pr.repoKey, pr.number)}`));
}

/**
 * #3533: THE FACT, OR NOTHING. `undefined` is a caller that does not ask (and a host that declares no tool): the key is then left out, and `orgHealthReadings` reads an omitted one as silent.
 * @param read the tool agreement read, `undefined` when the caller does not ask
 */
const toolAgreementFact = (read: ReturnType<typeof import("../../org-health/board-truth-and-access-readings.ts").readToolAgreement>): { toolAgreement?: { now: number; result: any; } | null; } => (read === undefined ? {} : { toolAgreement: read });

/**
 * THE FACT, OR NOTHING: `undefined` is a caller that does not ask (silent, the key left out), and `null` a refused read, which the signal says is unknown.
 * @param key the fact's key
 * @param read the read's value, `undefined` when the caller does not ask
 */
const factOrNothing = <K extends string, T>(key: K, read: T | undefined): Partial<Record<K, T>> =>
  (read === undefined ? {} : ({ [key]: read } as Record<K, T>));

/**
 * WHAT COULD LAND, for `no-merge-while-work-exists`: the green PRs (a PR whose hold has stopped excusing counts as the mergeable one it would be with the hold
 * lifted, #2996) and the claimable Ready rows (a Ready row whose wait is stale counts as one the wait is hiding).
 * @param input the rows, pull requests and decision args
 * @param input.prs the open pull requests
 * @param input.required the checks the gate requires
 * @param input.readyRows the Ready rows
 * @param input.prFiles the files each pull request changes
 * @param input.rowBranches the branch of each row
 * @param input.openRows the open rows
 * @param opts the hold check and the stale waits
 * @param opts.holdStands whether a hold still excuses a pull request
 * @param opts.stale the waits that stand although their condition is true
 */
function workThatCouldLand({ prs, required, readyRows, prFiles, rowBranches, openRows }: any, { holdStands, stale }: { holdStands?: (pr: any) => boolean; stale: import("../../holds/wait-condition.types.ts").StaleWait[]; }): { greenPrs: number; claimableRows: number; } {
  const staleReadyRows = stale.filter((s) => s.item.kind === "row" && s.item.labels.includes(READY_LABEL)).length;
  return {
    greenPrs: holdStands ? greenCountWithLapsedHoldsLifted(prs, required, holdStands) : shouldBeMerging(prs, required).length,
    claimableRows: partitionUnclaimed(readyRows, prFiles, { rowBranches, openRows }).offerable.length + staleReadyRows,
  };
}

/**
 * #2996: THE GREEN PULL REQUESTS, counting a PR whose hold has stopped excusing as the mergeable PR it would be with the hold lifted.
 * @param prs the open pull requests
 * @param required the checks the gate requires, `null` when unknown
 * @param holdStands whether a hold still excuses a pull request
 */
function greenCountWithLapsedHoldsLifted(prs: any[], required: string[] | null, holdStands: (pr: any) => boolean) {
  return shouldBeMerging(prs.map((pr) => (holdersOf(labelsOf(pr)).length > 0 && !holdStands(pr) ? withoutHold(pr) : pr)), required).length;
}
