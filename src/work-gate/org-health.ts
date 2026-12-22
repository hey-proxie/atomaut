// module: the org-health facts and orders -- what the tick reads and says about whether the org is landing work (#2898)
//
// MOVED OUT OF `work-gate.ts`, NOT REWRITTEN (#2898, the second split of #928's lever 2a, after #2542): the readings
// `orgHealthNow` hands to `org-health.ts` (red pull requests, the fleet's captures, the wait facts and the rulings
// the tick re-reads) and the orders built from them. Measured on #2898 over the pairs of pull requests that waited
// on B4: six rows waited behind fixes to exactly these definitions and nothing else in the file.
//
// THE BOUNDARY, as `work-gate/pr-orders.ts` states it: what only this family uses lives here, and what a family
// that stayed behind also uses (`readPrs`, `shouldBeMerging`, `partitionUnclaimed`, `holdExcused`'s callers) stays in
// `work-gate.ts` and is IMPORTED from it. That import is a cycle with the entry point, safe only while nothing
// here reads an imported binding at load time; the one top-level `const` here (`MAX_WAIT_READS`) is a literal.
// `redPrFacts` STAYED in `work-gate.ts`: it is the one place the gate asks `red-pr.ts`'s `isBrokenRed`, and
// `org-health.test.ts`'s #2956 guard accepts a file that reads the rollup only if it imports that decider, so the
// import and its one caller stay together. `work-gate.ts` re-exports every name this file exports that it exported before.
import { MAX_ROW_ORDERS_PER_TICK, sessionOf } from "./vocabulary.ts";
import { defaultRun, repoNow, readWithFirstWaveTogether } from "./reads/read-memo-and-exit.ts";
import { dispatchedLabJobsOrSay } from "./tick/tick-decisions-and-flags.ts";
import { readAgents } from "../herdr-agents.ts";
import { SIGNALS, MILESTONE_CLOCK_MINUTES } from "../org-health/thresholds.ts";
import {
  readLatestMerge, readTeamAccess, readReleaseRuns, readReleaseFailures,
} from "../org-health/sweep-readings.ts";
import { orgHealthTick, readFleetBuildIncidents, milestoneClockReading, orgHealthOrders } from "../org-health/fleet-build-readings.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import {
  splitHeldOnSatisfied, heldOnSatisfiedOrders, umbrellaEdgeOrders,
} from "./held-on-satisfied-orders.ts";
import { claimedScopesOf, scopeAddedReadings, scopeAddedOrders } from "./scope-added-orders.ts"; // #4759
import { idleHoldIncidents, idleHoldOrders } from "./idle-hold-incidents.ts"; // #571
import {
  fleetWaitingFacts, mergeRepositories, readMilestoneMoves, releaseRepositories, staleWaitOrders,
  waitTickFacts,
} from "./org-health-m1.ts";
import type { OrgHealthIo } from "./org-health-m1.ts";
import { MS_PER_MINUTE, accessSeamsOf, alsoTrippedOf, boardTruthEffect, boardTruthFact, capturesReadAt, factOrNothing, idleFact, landedFactsOf, lastMerge, liftedWaits, milestoneClockFact, noRead, readBoardGh, shelvedCircleFact, shelvingListOf, teamAccessRead, toolAgreementFact, waitStanding, withAlsoTripped } from "./org-health-m2.ts";
export { IDLE_CLAIM_REASON, adopterFacingDeclared, applyHoldLifts, boardTruthEffect, boardTruthFact, boardTruthNow, boardTruthOf, claimedRowFacts, liftResolvedHolds, liftableWaits, milestoneClockFact, needsHolderAgents, overdueFacts, postBoardTruth, readBoardGh, readBoardTruthAudit } from "./org-health-m2.ts";
export type { ClaimMoves, Holders } from "./org-health-m2.ts";
export { FLEET_CAPTURES_LEDGER, MAX_WAIT_READS, OVERDUE_IDLE_CLAIM_MINUTES, adopterRowKind, boardRowsOf, engineerSeats, fleetWaitingFacts, readFleetCaptures, readMilestoneMoves, readRefFacts, readSweepFact, readWaitFacts, readWaitRef, refFactOf, releaseHoldViaModule, releaseRepositories, reviewGatedFacts, rulingOrdersNow, staleWaitOrders, stalledPrFacts, waitTickFacts } from "./org-health-m1.ts";
export type { BoardTruthInput } from "./org-health-m1.ts";

/**
 * agent-org#1225: THE GH READS `orgHealthNow` makes that are not effects, ASKED TOGETHER by `readWithFirstWaveTogether` (the wave `readLanes` uses). The effects stay
 * inside `orgHealthNow`, AFTER these reads and on the data they read, each once: the release incidents (`raiseReleaseIncidents`), the hold releases the lifts make, and the board
 * post. Class repeat is an effect (it files rows), so it stays out of the wave. `releaseFailures` takes the project's runs the wave just read (`known`), as it always did.
 * `onReleaseRuns` hands the project's runs to the canary, which costs no second call.
 */
export function orgHealthTogether(args: Parameters<typeof orgHealthNow>[0], io: Parameters<typeof orgHealthNow>[1], gh: { repo: string; openRowsRead: any[] | null | undefined; claimedComments?: any[] | null; now: number; onReleaseRuns?: (runs: import("../org-health/sweep-readings.ts").ReleaseRuns | null) => void; onBoardTruthOffers?: (count: number | null) => void; }) {
  const openRowsRead = gh.openRowsRead ?? null;
  const herdr = openRowsRead === null ? null : readAgents(); // ONCE, outside the rehearsal: `readBoardFacts` would list the herdr agents again inside it
  const reads = readWithFirstWaveTogether((run) => {
    const releaseRuns = readReleaseRuns(run, gh.repo);
    const releaseFailures = readReleaseFailures(run, releaseRepositories(), { known: { [gh.repo]: releaseRuns } });
    const fleetBuild = readFleetBuildIncidents(run, gh.repo);
    const teamAccess = readTeamAccess(run);
    const lastMerge = readLatestMerge(run, mergeRepositories());
    const board = openRowsRead === null ? undefined : readBoardGh({ openRowsRead, claimedComments: gh.claimedComments, now: gh.now, repo: gh.repo, run, agents: () => herdr });
    return { releaseRuns, releaseFailures, fleetBuild, teamAccess, lastMerge, board };
  });
  gh.onReleaseRuns?.(reads.releaseRuns);
  return orgHealthNow(args, { ...io, onBoardTruthOffers: gh.onBoardTruthOffers, lastMergedAt: () => reads.lastMerge, readMilestoneMoves, readReleaseRuns: () => reads.releaseRuns, readReleaseFailures: () => reads.releaseFailures,
    readFleetBuildIncident: () => reads.fleetBuild, teamAccess: () => reads.teamAccess,
    readBoardTruth: (input) => (reads.board === undefined ? undefined : boardTruthEffect(reads.board, input, { repo: gh.repo })) });
}

/**
 * #2936: THE ORG-HEALTH TICK over what `main` already holds. Reads ONE new thing, the last merge (`GH_READS`); every other fact is a
 * value the tick computed for `decide`: the PRs with their owners, `required`, the offered rows, the #2845 streaks and the primary's
 * drift. `prsRead`/`readyRead` are the RAW reads, `null` for a refusal, because `decideArgs` carries them coalesced to `[]` and
 * a refused read must reach the detector as an unknown. A refusal of the streak read is the counter's own stderr line
 * (`claim-refusals: could not run`), which `repeating-lines.ts` offers if it persists; it reaches here as no streaks.
 *
 * #2980: THE FLEET FACTS ARE PASSED, because `orgHealthReadings` reads an OMITTED `fleet` as "this caller does not ask" -- silent -- so
 * a gate that never passed them had the idle-fleet signal dead for as long as nobody noticed. `openRowsRead` is the raw read for the
 * same reason as `prsRead`. `io` is for the test: the clock, the last merge, the ledger and the log, so nothing here needs a token.
 * #3486: `claimedComments` IS THE CLAIMED ROWS' COMMENTS (`readClaimedRowComments`), `undefined` WHEN THE CALLER DOES NOT ASK, so the claimed rows are not clocked (see `overdueFacts`).
 * #3731: `held` IS THE ORDERS THE GATE WITHHELD THIS TICK FOR A RUNNER START (`holdForGithubIncident`'s `held`), and a pull request one of them names is NOT COUNTED as red: `decided` is
 * the list from BEFORE the hold, so without it the red the gate chose not to wake anyone for tripped `red-pr-unattended` two hours later, a second alarm for a failure the org had
 * decided not to act on. NOTHING IS RECORDED: the next tick with the incident gone holds nothing, so the same red counts again by itself. `undefined` is a caller with no hold.
 * #3448: `pools` IS THE API BUDGETS THIS TICK'S OWN READS NAMED (`readRowsOffBoard` leaves the GraphQL one); EMPTY IS A REFUSED READ AND THE SIGNAL SAYS IT WAS NOT READ, never clear.
 * #4189: `keyedPrsRead` IS THE OPEN PULL REQUESTS OF THE DECLARED REPOSITORIES BESIDE THE FIRST, tagged `repoKey`/`repo`, and it feeds THE WAIT READ ONLY: `prsRead` is the first repository's own list and every other
 * reading here (red, overdue, idle) is about it. Absent, a keyed pull request's hold is never read, so no `Waiting-for` of it is ever lifted or ordered.
 * #4295: `readMilestoneMoves` is the seam for THE EXACT START OF THE MILESTONE CLOCK, called only when the proxy trips it (`exactMilestoneClock`). IT IS THE REAL READ EXACTLY WHEN THE MERGE READ IS: a caller that
 * passes its own `lastMergedAt` reaches no remote (every test does), so it gets no exact read unless it passes one, and the gate's call site passes neither.
 * @param [io] `readBoardTruth` (#4045) is `undefined` WHEN THE CALLER DOES NOT ASK, which is every test; the gate's call site passes `boardTruthNow`, which reads the closed rows, the merged PRs and herdr (a fixed three calls a tick) and posts the day's table, so no test reaches a remote; `readFleetBuildIncident` (#4405) is `undefined` WHEN THE CALLER DOES NOT ASK, which is every test; the gate's call site passes the real one (ONE `gh api` call a tick, the open `incident` issues), so no test reaches a remote; `readReleaseRuns` (#4001) is `undefined` WHEN THE CALLER DOES NOT ASK, which is every test; the gate's call site passes the real one (ONE `gh api` call a tick, three while the newest release is a failure), so no test reaches a remote; `teamAccess` (#3634) is the team-level read, ONE `gh api` call per declared team each tick (the 2-minute tick is 30 calls an hour of a 5,000-an-hour core pool, 0.6% per team, the same price as `lastMergedAt`), and NO CALL AT ALL for a project that declares no `teamAccess`; a test that must reach no remote passes `() => undefined` `readToolAgreement` (#3533) is `undefined` WHEN THE CALLER DOES NOT ASK, which is every test
 *           and the gate's call site passes the real one, so no test reaches a remote; `readWaits` (#2996) is the test's seam for the
 *           referenced items, so nothing here needs a token; `release` (#3364) is its seam for the hold release, so nothing here runs `pr-hold.ts`
 */
export function orgHealthNow({ prsRead, keyedPrsRead = [], readyRead, openRowsRead, claimedComments, decideArgs, decided, held, pools }: { prsRead: any[] | null; keyedPrsRead?: any[]; readyRead: any[] | null; openRowsRead: any[] | null; claimedComments?: any[] | null; decideArgs: any; decided: any[]; held?: { subject: string; }[]; pools?: import("../org-health/claim-and-tick-readings.ts").PoolReading[]; },
  io: OrgHealthIo = {}) {
  const { now, lastMergedAt, readCaptures, log, readCopies, readRefusals, onBoardTruthOffers, readLabJobs, readWaits, release, readHolderAgents, readToolAgreement, readNodeStrips, readReleaseRuns, readReleaseFailures, raiseReleaseIncidents, readFleetBuildIncident, readReleaseBehind, readClassRepeat, teamAccess, readBoardTruth, readFlagSwitches, readTickRecord, readTickHealth, readSweeps, readSessionPrOutside, readMoves } = ioSeamsOf(io);
  const { prs, required, primaryDrift, claimRefusals, claimFacts } = decideArgs;
  // #2996: THE WAITS ARE READ BEFORE THE READINGS, because a hold's excuse is now a question about its condition. `null` is a refused
  // list: the hold then keeps its label-only excuse (the old behaviour) and the two wait readings say unknown.
  const waits = liftedWaits(readWaits({ prsRead: prsRead === null ? null : [...prsRead, ...keyedPrsRead], openRowsRead, now }), { now, release });
  const { holdStands, stale } = waitStanding(waits, now);
  const shelved = prsRead === null || readyRead === null ? null : shelvingListOf(decideArgs); // ONCE: `partitionUnclaimed` reads each ready row's Region from the tree
  const milestoneClock = openRowsRead === undefined ? undefined : milestoneClockFact({ openRowsRead, prsRead, keyedPrsRead, now, declaration: homeProjectDeclaration() });
  const releaseRuns = readReleaseRuns(); // #4001: FIRST, because the gate's per-repository read reuses the project's runs this one kept
  const releaseFailures = readReleaseFailures(); // agent-org#887: read ONCE, because the facts and the incident are the same reads
  if (Array.isArray(releaseFailures)) raiseReleaseIncidents(releaseFailures);
  const facts = {
    now,
    ...lastMerge(lastMergedAt()),
    ...landedFactsOf({ prs, prsRead, readyRead, openRowsRead, claimedComments, decideArgs, decided, held, holdStands, stale, required, claimFacts, readHolderAgents, now, primaryDrift, claimRefusals }),
    ...rowsFactsOf({ prsRead, keyedPrsRead, readyRead, openRowsRead, pools, waits, now, readCaptures, readLabJobs, shelved, milestoneClock }),
    ...accessFactsOf({ readToolAgreement, readNodeStrips, releaseRuns, releaseFailures, readFleetBuildIncident, readReleaseBehind, readClassRepeat }),
    ...gateFactsOf({ teamAccess, readFlagSwitches, readTickRecord, readSweeps, readTickHealth, readSessionPrOutside, readBoardTruth, openRowsRead, claimedComments, waits, now }),
  };
  // #5157: the ledger is the HOST'S unless a caller hands over its own; the lab-jobs test passes `() => []`, so a busy host cannot trip it
  const proxyReadings = orgHealthTick(facts, tickIoOf({ log, readCopies, readRefusals, onBoardTruthOffers }));
  const readings = exactMilestoneClock({ orders: proxyReadings, fact: milestoneClock, now, merge: facts, readMoves, log });
  return ordersOf({ readings, stale, waits, openRowsRead, claimedComments, prsRead, keyedPrsRead, now });
}

/**
 * The tick's seams with their defaults applied: every reader the io did not name falls to the real one, except the exact-start
 * read, which is the real one exactly when the merge read is real (#4295).
 *
 * @param io the tick's injected readers, as the caller gave them
 */
function ioSeamsOf(io: OrgHealthIo) {
  const { now = Date.now(), lastMergedAt = () => readLatestMerge(defaultRun, mergeRepositories()), readCaptures = capturesReadAt, log, readCopies, readRefusals, onBoardTruthOffers,
    readLabJobs = dispatchedLabJobsOrSay, readWaits = waitTickFacts, release, readHolderAgents = readAgents, readSessionPrOutside,
    readMilestoneMoves: readMoves = io.lastMergedAt === undefined ? readMilestoneMoves : undefined } = io; // #4295: the real exact-start read exactly when the merge read is real
  return { now, lastMergedAt, readCaptures, log, readCopies, readRefusals, onBoardTruthOffers, readLabJobs, readWaits, release, readHolderAgents, readSessionPrOutside, readMoves, ...accessSeamsOf(io), ...gateSeamsOf(io) };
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

/** Every seam {@link ioSeamsOf} gives `orgHealthNow` after its defaults are applied. */
type HealthSeams = ReturnType<typeof ioSeamsOf>;

/** The rows' facts' readings: the row reads, the waits and the shelving list. */
type RowsFactsSeams = Readonly<Pick<HealthSeams, "readCaptures" | "readLabJobs" | "now"> & {
  prsRead: any[] | null; keyedPrsRead: any[]; readyRead: any[] | null; openRowsRead: any[] | null;
  pools: import("../org-health/claim-and-tick-readings.ts").PoolReading[] | undefined; waits: ReturnType<typeof liftedWaits>;
  shelved: Map<number, string> | null; milestoneClock: ReturnType<typeof milestoneClockFact> | undefined;
}>;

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
    ...(openRowsRead !== undefined && { stateRows: openRowsRead }), // #3942: the rows this tick already read, so the signal costs no call
    ...(openRowsRead !== undefined && { idle: idleFact({ openRowsRead, prsRead, readyRead, shelved, now }) }), // #3943: the same rows, and the gate's own shelving list
    ...(openRowsRead !== undefined && { shelvedCircle: shelvedCircleFact({ openRowsRead, prsRead, keyedPrsRead, shelved }) }), // #4401: the same rows, PRs and shelving list, and no call of its own
    ...(milestoneClock !== undefined && { milestoneClock }), // #4231: the same rows and PRs, and no call of its own
    ...(pools !== undefined && { pools: pools.length > 0 ? pools : null }),
  };
}

/** The access reads and the two release readings `accessFactsOf` turns into facts. */
type AccessFactsSeams = Readonly<Pick<HealthSeams, "readToolAgreement" | "readNodeStrips" | "readFleetBuildIncident" | "readReleaseBehind" | "readClassRepeat"> & {
  releaseRuns: ReturnType<NonNullable<HealthSeams["readReleaseRuns"]>>; releaseFailures: ReturnType<NonNullable<HealthSeams["readReleaseFailures"]>>;
}>;

/**
 * The access and release facts: the tool agreement, the node strips, the release runs and their failures, the fleet build
 * incident, the release behind and the class repeat. PURE.
 *
 * @param seams the access reads and the two release readings
 */
function accessFactsOf(seams: AccessFactsSeams) {
  return {
    ...toolAgreementFact(seams.readToolAgreement()),
    ...factOrNothing("nodeStrips", seams.readNodeStrips()), // #4390
    ...factOrNothing("releaseRuns", seams.releaseRuns), // #4001
    ...(seams.releaseFailures !== undefined && { releaseFailures: seams.releaseFailures }), // agent-org#887: one reading per released repository, which replaces the one above
    ...factOrNothing("fleetBuildIncident", seams.readFleetBuildIncident()), // #4405
    ...factOrNothing("releaseBehind", seams.readReleaseBehind()), // #4128
    ...factOrNothing("classRepeat", seams.readClassRepeat()), // #4126
  };
}

/** The gate's reads and the rows and waits `gateFactsOf` folds into its facts. */
type GateFactsSeams = Readonly<Pick<HealthSeams, "teamAccess" | "readFlagSwitches" | "readTickRecord" | "readSweeps" | "readTickHealth" | "readSessionPrOutside" | "readBoardTruth"> & {
  openRowsRead: any[] | null; claimedComments: any[] | null | undefined; waits: ReturnType<typeof liftedWaits>; now: number;
}>;

/**
 * The gate's facts: the team access, the flag switches, the tick record and health, the sweeps, the session PRs classed
 * outside, and the board-truth audit (#4045). PURE.
 *
 * @param seams the gate's reads, the rows and the waits
 */
function gateFactsOf(seams: GateFactsSeams) {
  return {
    ...factOrNothing("teamAccess", seams.teamAccess()), // #3634
    ...factOrNothing("flagSwitches", seams.readFlagSwitches()), // agent-org#1135
    ...factOrNothing("tickRecord", seams.readTickRecord()), // agent-org#1208
    ...factOrNothing("sweeps", seams.readSweeps()), // agent-org#1418
    ...factOrNothing("tickHealth", seams.readTickHealth()), // agent-org#1135
    ...(seams.readSessionPrOutside && { sessionPrOutside: seams.readSessionPrOutside() }), // agent-org#1667
    ...boardTruthFact({ openRowsRead: seams.openRowsRead, claimedComments: seams.claimedComments, waitFacts: seams.waits?.facts ?? null, now: seams.now }, seams.readBoardTruth), // #4045
  };
}

/** The ledger's seams `tickIoOf` hands to `orgHealthTick`, as the caller gave them. */
type TickIoSeams = Readonly<Pick<HealthSeams, "log" | "readCopies" | "readRefusals" | "onBoardTruthOffers">>;

/**
 * The ledger's seams, each handed over only when the caller named it (#5157: the host's ledger stays the host's otherwise).
 *
 * @param seams the ledger's seams, as the caller gave them
 */
function tickIoOf(seams: TickIoSeams) {
  const { log, readCopies, readRefusals, onBoardTruthOffers } = seams;
  return { ...(log && { log }), ...(readCopies && { readCopies }), ...(readRefusals && { readRefusals }), ...(onBoardTruthOffers && { onBoardTruthOffers }) };
}

/** The readings, the waits and the rows `ordersOf` turns into the tick's orders. */
type OrdersSeams = Readonly<{
  readings: ReturnType<typeof exactMilestoneClock>; stale: import("../wait-condition.ts").StaleWait[]; waits: ReturnType<typeof liftedWaits>;
  openRowsRead: any[] | null; claimedComments: any[] | null | undefined; prsRead: any[] | null; keyedPrsRead: any[]; now: number;
}>;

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
    ...idleHoldOrders(idleHoldIncidents({ prs: prsRead === null ? null : [...prsRead, ...keyedPrsRead], facts: waits?.facts ?? null, now, repo: repoNow() }), cap)]; // #571: no call of its own
}

/**
 * #4295: THE MILESTONE CLOCK STARTS AT THE REAL LAST MOVE, not at the last merge. The tick's proxy (`lastMergedAt`) is later than the milestone's own last claim or pull request ending whenever
 * anything else merged, and EARLIER than it when a claim was released or a pull request closed with no merge: it then trips an idle milestone that moved 30 minutes ago. So when the proxy has
 * ALREADY tripped (the only path that would alarm) ONE conditional read (`readMilestoneMoves`) takes the later of the proxy and the milestone's latest move and the reading is made again.
 * A HEALTHY TICK MAKES NO EXTRA CALL: a clear or unknown proxy reading returns the orders untouched. A refused or too-short read is UNKNOWN (said on `log`, no order), never clear.
 */
function exactMilestoneClock({ orders, fact, now, merge, readMoves, log = (line) => process.stderr.write(line) }: {
        orders: ReturnType<typeof orgHealthOrders>; fact: ReturnType<typeof milestoneClockFact> | undefined; now: number; merge: { lastMergedAt: number | null; };
        readMoves: typeof readMilestoneMoves | undefined; log?: (line: string) => void;
    }) {
  const signal = SIGNALS.MILESTONE_CLOCK;
  const proxied = orders.filter((order) => order.subject === signal);
  const hasNothingToRead = readMoves === undefined || proxied.length === 0 || !fact;
  if (hasNothingToRead || merge.lastMergedAt === null) return orders;
  let moves = null;
  try {
    moves = readMoves({ primary: fact.primaries[0].number, openRows: fact.rows.map((r) => r.number), since: now - MILESTONE_CLOCK_MINUTES * MS_PER_MINUTE });
  } catch { /* an unreadable result is UNKNOWN, said below */ }
  const reading = moves === null ? null : milestoneClockReading({ now, fact: { ...fact, endedAt: Math.max(merge.lastMergedAt, moves.at ?? 0) } });
  if (reading === null) log(`org-health: ${signal} UNKNOWN -- the milestone's own last claim, row and pull request moves could not be read, so the proxy's start (the last merge) is not trusted; it is not read as clear.\n`);
  else if (reading.status === "unknown") log(`org-health: ${signal} UNKNOWN -- ${reading.detail}; it is not read as clear.\n`);
  const renewed = reading?.status === "tripped" ? orgHealthOrders([reading]) : [];
  const also = alsoTrippedOf(proxied[0].prompt);
  return orders.flatMap((order) => {
    if (order.subject !== signal) return renewed.length > 0 ? [order] : [{ ...order, prompt: withAlsoTripped(order.prompt, alsoTrippedOf(order.prompt).filter((s) => s !== signal)) }];
    return order === proxied[0] ? renewed.map((o) => ({ ...o, prompt: withAlsoTripped(o.prompt, also) })) : [];
  });
}

