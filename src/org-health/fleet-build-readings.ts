import type { NodeStripFact } from "../node-strips-types.ts";
import { boardTruthTable } from "../board-truth-audit.ts";
import type { FlagLedger } from "../flag-switch-ledger.ts";
import type { TickHealth, TickRecordState } from "../work-tick-health.ts";
import { openIncidentsOf } from "../ticket-port/open-incidents.ts";
import { CLASS_REPEAT_WINDOW_MS, FAILURE_CLASSES_PATH, CLASS_LABEL_PREFIX, groupByClass, newestOccurrence, occurrencesOf } from "../class-repeat.ts";
import { FIRST_READERS, FLEET_BUILD_INCIDENT_LINE, FLEET_BUILD_MIXED_HOURS, MAX_NAMED, MAX_REASON_CHARS, MILESTONE_CLOCK_MINUTES, MS_PER_HOUR, MS_PER_MINUTE, OFFERED_TO, SIGNALS, ageText, clear, isoOf, noMergeReading, type Reading, type RedPr, type ReviewGatedPr, type ToolAgreement, unknown } from "./thresholds.ts";
import {
  autoOffRefusalReading, fleetIdleReading, overdueReading, primaryReading, readAutoOffRefusal,
  redPrReading, refusedRowReading, reviewGatedUnaskedReading, staleWaitReading, type AutoOffFact,
  type FleetCaptures, type FleetWaiting, type OverdueCandidate, waitWithoutReasonReading,
} from "./overdue-readings.ts";
import {
  BOARD_TRUTH_PAIRS_FILE, boardTruthPairStep, boardTruthReading, boardTruthReadings,
  idleWithOpenRowsSignal, nodeCannotStripReading, shelvedCircleReading, stateLabelReading,
  teamAccessReading, toolVersionReading, type BoardTruthOffer, type BoardTruthPairs,
  type CopyPair, type ShelvedCircle, type TeamAccessFact,
} from "./board-truth-and-access-readings.ts";
import { copyDriftReading, readDeclaredCopies, releaseFailedReading, releaseFailureReadings, sweepOverdueReading, type ReleaseFailureRead, type ReleaseRuns, type SweepFact } from "./sweep-readings.ts";
import {
  claimRefusalStormReading, flagSwitchReading, manualRerunsReading, readClaimRefusals,
  requiredRedOn5xxReading, tickRecordReading, tickWallReading, type ClaimRefusal,
  type PoolReading, type RerunOn5xx, type RerunSeen,
} from "./claim-and-tick-readings.ts";
import {
  MACHINERY_SIGNALS, approvedDirtyReadings, approvedRequiredReadings, poolLowReading,
  sessionPrOutsideReadings, type ApprovedDirtyFacts, type ApprovedRequiredFacts,
  type SessionPrOutsideFact,
} from "./hold-and-rerun-readings.ts";
import { REMEDY, boardTruthOfferCount, boxesBehindOf, copiesToCompare, filingText, isPairKeyOn, realBoardTruthPairIo, releaseBehindReadings, rowCovering } from "./fleet-build-pair-reads.ts";
import type { BoardTruthPairIo } from "./fleet-build-pair-reads.ts";
export { boardTruthOfferCount, realBoardTruthPairIo, releaseBehindReadings } from "./fleet-build-pair-reads.ts";
export type { BoardTruthPairIo } from "./fleet-build-pair-reads.ts";
export { type CanarySample, type CanaryState, type FlagRecord, type SignalReading, emptyCanaryState, machineryFlagOn, parseCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";

/** An open build incident, as `readFleetBuildIncidents` keeps it: its body was read for the line and is not kept. `createdAt` is ISO, as the API gives it. */
export type FleetBuildIncident = { number: number; title: string; createdAt: string; };

/**
 * THE FACT FOR `fleetBuildMixedReading` (#4405): ONE REST CALL on the core pool for the OPEN issues labelled `incident` in `repo`, KEPT WHEN THEIR BODY CARRIES
 * {@link FLEET_BUILD_INCIDENT_LINE} on a line of its own. A pull request is not an incident and is dropped. `null` is a refused or unparseable list, a stated unknown and never "no incident".
 */
export function readFleetBuildIncidents(run: (args: string[]) => string, repo: string): FleetBuildIncident[] | null {
  const issues = openIncidentsOf(repo, run);
  if (issues === null) return null;
  return issues.filter((issue) => typeof issue.body === "string" && issue.body.split(/\r?\n/).some((line) => line.trim() === FLEET_BUILD_INCIDENT_LINE))
    .map(({ number, title, createdAt }) => ({ number, title, createdAt }));
}

const rowsText = (rows: import("../class-repeat.ts").ClassRow[]): string => rows.map((r) => `#${r.number}`).join(", ");

/**
 * One OPEN row of the primary milestone. `state` is why nobody is building it (`parked`, `date-held`, `blocked by #7`, `ready, unclaimed` ...) and `owes` who owes its next move.
 */
export type ClockRow = { number: number, createdAt: number | null, claimed: boolean, state: string, owes: string, epic?: boolean };
/**
 * `primaries` are the milestones marked `Primary: yes` that the open rows name, `rows` the open rows of the one primary (empty unless there is exactly one), `prsClose` the row numbers open pull requests declare they close (`null`: the pull requests were not read), and `endedAt` when the last claim or pull request ended (`null`: not read).
 */
export type MilestoneClockFact = { primaries: { number: number, title: string }[], rows: ClockRow[], prsClose: number[] | null, endedAt: number | null };

/** @returns who is ordered: the signal's first reader if it has one, then `ceo`, who takes every signal */
const readersOf = (signal: string): string[] => [...(FIRST_READERS[signal] ? [FIRST_READERS[signal]] : []), OFFERED_TO];

/** A pair key is the row number then the question name, as `boardTruthPairOffers` builds it (`5577wait-already-true`). */
const BOARD_TRUTH_PAIR_KEY = /^\d+[a-z][a-z-]*$/;

/**
 * THE WHOLE TICK: say each unknown on stderr, return the orders. NEVER THROWS -- a detector that can crash the gate stops every
 * order behind it (`repeatingLinesTick`'s rule). Only unknowns are written: a tripped signal's report is its order, and a
 * line written every tick for a standing condition would be offered by `repeating-lines.ts` as a fault of its own.
 * THE COPIES ARE READ HERE, from disk, when the caller gives none: they are files of the checkout the tick runs from, so no
 * caller has them already, and a leaf that reads them keeps `work-gate.ts` out of it. In an extracted tree no original is
 * found, so the reading is left out rather than stated unknown every tick (`copiesToCompare`).
 */
export function orgHealthTick(facts: Parameters<typeof orgHealthReadings>[0], { log = (line) => process.stderr.write(line), readCopies = () => readDeclaredCopies(), readAutoOff = () => readAutoOffRefusal(), readRefusals = () => readClaimRefusals(), boardTruthIo = realBoardTruthPairIo(), onBoardTruthOffers }: Partial<TickIo> = {}) {
  try {
    return tickOrders(facts, { log, readCopies, readAutoOff, readRefusals, boardTruthIo, onBoardTruthOffers });
  } catch (err) {
    log(`org-health: could not run (${String((err as any)?.message ?? err).split("\n")[0].slice(0, MAX_REASON_CHARS)}) -- no order this tick.\n`);
    return [];
  }
}

/** What {@link orgHealthTick} reads and writes through. */
type TickIo = { log: (line: string) => void; readCopies: () => CopyPair[] | null; readAutoOff: () => AutoOffFact; readRefusals: () => ClaimRefusal[] | null; boardTruthIo: BoardTruthPairIo; onBoardTruthOffers?: (count: number | null) => void; };

function tickOrders(facts: Parameters<typeof orgHealthReadings>[0], io: TickIo) {
  const { log, onBoardTruthOffers } = io;
  const readings = tickReadings(facts, io);
  for (const r of readings) if (r.status === "unknown") log(`org-health: ${r.signal} UNKNOWN -- ${r.detail}; it is not read as clear.\n`);
  onBoardTruthOffers?.(boardTruthOfferCount(readings)); // a11ign#5681: the canary's count, handed up and not returned, so the orders stay what they were
  return orgHealthOrders(readings);
}

function tickReadings(facts: Parameters<typeof orgHealthReadings>[0], { log, readCopies, readAutoOff, readRefusals, boardTruthIo }: TickIo): Reading[] {
  const copies = facts.copies !== undefined ? facts.copies : copiesToCompare(readCopies());
  const autoOff = facts.autoOff !== undefined ? facts.autoOff : readAutoOff();
  const claimRefusals = facts.claimRefusals !== undefined ? facts.claimRefusals : readRefusals();
  const boardTruthOffers = facts.boardTruth === undefined ? undefined : boardTruthPairOffers({ audit: facts.boardTruth, now: facts.now, io: boardTruthIo, log }); // agent-org#1670
  return orgHealthReadings({ ...facts, autoOff, claimRefusals, ...(copies === undefined ? {} : { copies }), ...(boardTruthOffers === undefined ? {} : { boardTruthOffers }) });
}

/**
 * agent-org#1670: THE PAIR OFFERS OF THIS TICK. `undefined` when the flag is OFF (or its state is unreadable, which reads OFF, `machineryFlagOn`'s rule), so the set-keyed
 * reading stands as it always has; otherwise the offers `boardTruthPairStep` makes, with the pairs file written. A pairs file that cannot be read or written makes NO offer this
 * tick, said on stderr, and the next tick offers again: a state read wrong would forget a pair already offered, so a failure never falls back to the set-keyed order.
 */
export function boardTruthPairOffers({ audit, now, io, log = (line) => process.stderr.write(line) }: { audit: Parameters<typeof boardTruthReading>[0]["audit"]; now: number; io: BoardTruthPairIo; log?: (line: string) => void; }): BoardTruthOffer[] | undefined {
  if (audit === null || audit.findings.length === 0) return undefined;
  if (!isPairKeyOn(io, log)) return undefined;
  return offerPairs({ audit, now, io, log });
}

/** One tick's board audit with findings, and the state its pairs are kept in. */
type PairTick = { audit: NonNullable<Parameters<typeof boardTruthReading>[0]["audit"]>; now: number; io: BoardTruthPairIo; };

function offerPairs({ log, ...tick }: PairTick & { log: (line: string) => void; }): BoardTruthOffer[] {
  try {
    return recordPairStep(tick);
  } catch (error) {
    log(`org-health: ${BOARD_TRUTH_PAIRS_FILE} could not be read or written (${String((error as Error).message).split("\n")[0].slice(0, MAX_REASON_CHARS)}) -- no board order this tick; the next tick offers again.\n`);
    return [];
  }
}

function recordPairStep({ audit, now, io }: PairTick): BoardTruthOffer[] {
  const step = boardTruthPairStep({ pairs: parseBoardTruthPairs(io.readPairs()), present: audit.findings.map((f) => `${f.number}${f.question}`), now });
  io.writePairs(`${JSON.stringify(step.pairs, null, 1)}\n`);
  return step.offers;
}

/**
 * @returns the pairs file as it stands: `{}` when absent. A file that is not an object of pairs, or holds an entry that is not `{offers, lastSeen}` (a whole
 * count of at least 1, a finite clock), THROWS, because a pairs state read wrong would offer every standing pair again, or rewrite a NaN count that offers nothing.
 */
function parseBoardTruthPairs(text: string | null): BoardTruthPairs {
  if (text === null || text.trim() === "") return {};
  const raw = JSON.parse(text) as unknown;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${BOARD_TRUTH_PAIRS_FILE} is not an object of pairs`);
  for (const [pair, seen] of Object.entries(raw)) {
    if (!isPairEntry(pair, seen)) throw new Error(`${BOARD_TRUTH_PAIRS_FILE} entry "${pair}" is not {offers, lastSeen} for a row and question`);
  }
  return raw as BoardTruthPairs;
}

function isPairEntry(pair: string, seen: unknown): boolean {
  const { offers, lastSeen } = (typeof seen === "object" && seen !== null ? seen : {}) as { offers?: unknown; lastSeen?: unknown; };
  return BOARD_TRUTH_PAIR_KEY.test(pair) && typeof offers === "number" && Number.isInteger(offers) && offers >= 1
    && typeof lastSeen === "number" && Number.isFinite(lastSeen);
}

/**
 * ONE ORDER PER TRIPPED SIGNAL, to `ceo` (and to the signal's first reader where `FIRST_READERS` names one), the numbers in the prompt. THE PROMPT CARRIES THE OTHER TRIPPED SIGNALS, because a
 * session is delivered one order per tick (`repeating-lines.ts`' reason). An unknown or clear reading emits nothing here.
 */
export function orgHealthOrders(readings: Reading[]): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[] {
  const tripped = readings.filter((r) => r.status === "tripped" && r.incidentOnly !== true); // agent-org#887: an incident-only reading is raised as an incident and orders no one
  return tripped.flatMap((reading) => readersOf(reading.signal).map((session) => {
    const others = tripped.filter((o) => o !== reading).map((o) => o.signal);
    const when = reading.firstTrippedAt ? ` It first tripped at ${isoOf(reading.firstTrippedAt)}.` : "";
    return {
      session,
      cause: "org-health",
      subject: reading.signal,
      discriminator: (reading.discriminator as string),
      prompt: `ORG HEALTH: \`${reading.signal}\` HAS TRIPPED. ${reading.detail}.${when}\n${REMEDY[reading.signal]}\n`
        + "This is asked because the org fixes what it is told about and does not look (the chairman, 2026-10-01): leave the place "
        + "better than you found it, and say on #928 what you found and did. It holds for two hours unchanged and stops when the "
        + `condition clears.${others.length > 0 ? `\nALSO TRIPPED (${others.length}): ${others.join(", ")}.` : ""}`,
      causeKey: `${session}/org-health/${reading.discriminator}`,
    };
  }));
}

/**
 * THE READINGS, in a fixed order: the four of #2936, then the two of #2937 and the outcome clock (#3486, which replaced #2970's) WHEN ITS FACT IS GIVEN. An OMITTED fact (`undefined`) is
 * "this caller does not ask", which is silent; `null` is "asked and refused", which is a stated unknown. The two must not share a
 * value, or a gate that never wired the fleet read would log an unknown every tick for a fault nobody can fix from the log.
 * @param facts `claimRefusals` (agent-org#889) is `readClaimRefusals()`'s answer, which `orgHealthTick` reads itself when the caller gives none; `shelvedCircle` (#4401) is `shelvedCircles`' answer over the shelving list and pull requests the tick already read, `null` for a refused read and OMITTED when the caller does not ask; `milestoneClock` (#4231) is the primary milestone's rows and the pull requests that close them, `null` for a refused open-row read and OMITTED when the caller does not ask; `classRepeat` (#4126) is `readClassRepeat()`'s answer, `null` or `{ unreadable }` for a refused read and OMITTED when the caller does not ask; facts `boardTruth` (#4043) is `boardTruthAudit`'s answer over the rows the tick already read, `null` for a refused read and OMITTED when the caller does not ask; `releaseRuns` (#4001) is `readReleaseRuns()`'s answer, `null` for a refused read and OMITTED when the caller does not ask; `releaseFailures` (agent-org#887) is `readReleaseFailures()`'s answer, one entry per repository the org releases, `null` for a repository list that could not be made and OMITTED when the caller does not ask; WHEN GIVEN IT REPLACES `releaseRuns`' reading; `idle` (#3943) is `idleWithOpenRowsReading`'s answer over the rows the tick already read, OMITTED when the caller does not ask; `stateRows` (#3942) is the open rows the tick already read, `null` for a refused read and OMITTED when the caller does not ask; `autoOff` (#3853) is `readAutoOffRefusal()`'s answer, which `orgHealthTick` reads itself when the caller gives none; `teamAccess` (#3634) is `readTeamAccess()`'s answer, OMITTED when the project declares none; `toolAgreement` (#3533) is `readToolAgreement()`'s answer, OMITTED when the caller does not ask; `pools` (#3448) is the API budgets the tick read, `null` when none was; the order-stall reading is the WAKER's and rides `orderStallOrders`
 * @param facts.now the tick's instant, in epoch milliseconds
 * @param facts.lastMergedAt the time of the last merge, `null` when it could not be read
 * @param facts.lastMergedIn the repository that merge was in (#4047), named in the detail when the caller knows it
 * @param facts.work what could have merged: the green unheld PRs and the claimable Ready rows, `null` when it could not be read
 * @param facts.redPrs the open PRs whose required check has settled red, `null` for a refused read
 * @param facts.reviewGated the review-gated red PRs and whether each was asked (#1538); OMITTED is "does not ask", `null` a refused read
 * @param facts.refusals the refused Ready rows, each with its reason and how many ticks it was refused, `null` when the counter was not read
 * @param facts.drift the primary checkout's drift from `origin/main` -- behind, ahead and dirty -- `null` when the primary could not be asked
 * @param facts.primarySince the time the primary's staleness is measured from, `null` when the drift carried nothing to date it by
 * @param facts.fleet the fleet's 24 h capture count and its last capture, `null` a read refused or never made and never "idle"
 * @param facts.waiting the fleet-gated rows and lab jobs waiting, riding the fleet reading
 * @param facts.copies the declared copy/original pairs whose texts are compared (#2937), `null` for a read that could not run
 * @param facts.overdue the overdue clock's items and unread reads, OMITTED when the caller does not ask
 * @param facts.overdue.items the overdue candidates, `null` for a refused PR read
 * @param facts.overdue.unread the other reads the clock needed and was refused (the rows)
 * @param facts.waits the stale and reasonless waits and how many waits are manual (#2996), OMITTED when the caller does not ask
 * @param facts.sweeps each declared repository's last whole read (#1418); OMITTED is "does not ask"
 * @param facts.pools the API budgets the tick read (#3448), `null` when none was
 * @param facts.toolAgreement `readToolAgreement()`'s answer (#3533), OMITTED when the caller does not ask
 * @param facts.nodeStrips the host's `node` strips-types facts; `undefined` when the caller does not ask, `null` when the read was refused
 * @param facts.teamAccess `readTeamAccess()`'s answer (#3634), OMITTED when the project declares none
 * @param facts.autoOff `readAutoOffRefusal()`'s answer (#3853), which the tick reads itself when the caller gives none
 * @param facts.stateRows the open rows the tick already read (#3942), `null` for a refused read and OMITTED when the caller does not ask
 * @param facts.idle `idleWithOpenRowsReading`'s answer over the rows the tick already read (#3943), OMITTED when the caller does not ask
 * @param facts.shelvedCircle `shelvedCircles`' answer over the shelving list and the tick's pull requests (#4401), `null` for a refused read
 * @param facts.releaseRuns `readReleaseRuns()`'s answer (#4001), `null` for a refused read and OMITTED when the caller does not ask
 * @param facts.releaseFailures `readReleaseFailures()`'s answer (agent-org#887), one entry per repository the org releases; given, it replaces `releaseRuns`' reading
 * @param facts.fleetBuildIncident the open fleet build incident issues (#4405), `null` for a refused read, which is unknown and never clear
 * @param facts.releaseBehind the release-behind-main facts per repository (#4128); a repository whose read was refused is unknown
 * @param facts.boardTruth `boardTruthAudit`'s answer over the rows the tick already read (#4043), `null` for a refused read
 * @param facts.boardTruthOffers the pairs offered this tick when `BOARD_TRUTH_PAIR_FLAG` is on (#1670); OMITTED keeps the set-keyed reading
 * @param facts.classRepeat `readClassRepeat()`'s answer (#4126), `null` or `{ unreadable }` for a refused read
 * @param facts.milestoneClock the primary milestone's rows and the pull requests that close them (#4231), `null` for a refused open-row read
 * @param facts.claimRefusals `readClaimRefusals()`'s answer (agent-org#889), which the tick reads itself when the caller gives none
 * @param facts.rerunsOn5xx `readRerunsOn5xx()`'s answer (#1218), `null` for an unreadable ledger and OMITTED when the caller does not ask
 * @param facts.rerunsSeen the reruns the code host shows (#1218), `null` for a refused read; read with `rerunsOn5xx`
 * @param facts.flagSwitches `readFlagLedger()`'s answer (#1135), `null` for a refused read, and the live gate hands it over
 * @param facts.tickRecord the tick record's state file as `readTickRecordState` reads it (#1208); OMITTED when the caller does not ask
 * @param facts.tickHealth the tick wall's p50/p95 and the `tick-overran` wakes of the last 24 h (#1208); `null` is a cost file that could not be read
 * @param facts.approvedDirty the approved-DIRTY readings (#1168); `enabled` is `health.approvedDirty`'s decision
 * @param facts.approvedRequired the approved-REVIEW_REQUIRED reading (#1248); `enabled` is `health.approvedRequired`'s decision
 * @param facts.sessionPrOutside the named classed-OUTSIDE pull requests (#1667); `enabled` is `reviews.outsideSessionPr`'s decision
 */
export function orgHealthReadings(facts: {
        now: number; lastMergedAt: number | null; lastMergedIn?: string | null; work: { greenPrs: number; claimableRows: number; } | null; redPrs: RedPr[] | null;
        /** agent-org#1538: the review-gated red PRs and whether each was asked; OMITTED is "does not ask", `null` a refused read */
        reviewGated?: ReviewGatedPr[] | null;
        refusals: Record<string, { reason: string; ticks: number; }> | null;
        drift: { behind: number; ahead: number; dirty: string[]; } | null; primarySince: number | null;
        fleet?: FleetCaptures | null; waiting?: FleetWaiting | null; copies?: CopyPair[] | null; overdue?: { items: OverdueCandidate[] | null; unread?: string[]; };
        waits?: { stale: Parameters<typeof staleWaitReading>[0]["stale"]; bare: Parameters<typeof waitWithoutReasonReading>[0]["bare"]; manual: number; } | null;
        /** agent-org#1418: each declared repository's last whole read; OMITTED is "does not ask" (a poll host stamps nothing, so the live gate asks only on a webhook host) */
        sweeps?: SweepFact;
        pools?: PoolReading[] | null; toolAgreement?: { result: ToolAgreement; } | null; nodeStrips?: NodeStripFact | null; teamAccess?: TeamAccessFact; autoOff?: AutoOffFact; stateRows?: Parameters<typeof stateLabelReading>[0]["rows"]; idle?: import("../idle-with-open-rows.ts").IdleRows; shelvedCircle?: ShelvedCircle[] | null; releaseRuns?: ReleaseRuns | null; releaseFailures?: ReleaseFailureRead[] | null; fleetBuildIncident?: FleetBuildIncident[] | null; releaseBehind?: import("../release-behind-main.ts").RepoFact[] | null; boardTruth?: Parameters<typeof boardTruthTable>[0] | null; /** agent-org#1670: the pairs offered this tick when `BOARD_TRUTH_PAIR_FLAG` is on (`orgHealthTick` makes them); OMITTED keeps the set-keyed reading. */ boardTruthOffers?: BoardTruthOffer[] | null;
        classRepeat?: import("../class-repeat.ts").ClassRepeatFact | null; milestoneClock?: Omit<MilestoneClockFact, "endedAt"> | null;
        claimRefusals?: ClaimRefusal[] | null;
        /** agent-org#1218: `readRerunsOn5xx()`'s answer, `null` for an unreadable ledger and OMITTED when the caller does not ask (a default read would put a signal into every tick test, #1073). */
        rerunsOn5xx?: RerunOn5xx[] | null;
        /** agent-org#1218: reruns the code host shows (`RerunSeen`), `null` for a refused read and OMITTED when the caller does not ask; read with `rerunsOn5xx`, whose absence makes it unknown. */
        rerunsSeen?: RerunSeen[] | null;
        /**
         * agent-org#1135: `readFlagLedger()`'s answer, `null` for a refused read and OMITTED when the caller does not ask. THE TICK DOES NOT READ IT ITSELF, unlike the copies and the refusal ledger:
         * a default read of the project's declarations put a signal into 25 tests that assert the exact orders of a tick (the shape of agent-org#1073), so the live gate hands it over (`work-gate.ts`).
         */
        flagSwitches?: FlagLedger | null;
        /** agent-org#1208: the tick record's state file as `readTickRecordState` reads it; OMITTED when the caller does not ask, and handed over by the live gate for the reason `flagSwitches` is. */
        tickRecord?: TickRecordState;
        /** agent-org#1208: the tick wall's p50/p95 and the `tick-overran` wakes of the last 24 h (`tickHealthOf`); `null` is a cost file that could not be read, OMITTED is "does not ask". */
        tickHealth?: TickHealth | null;
        /** agent-org#1168: the approved-DIRTY readings. `enabled` is `health.approvedDirty`'s decision; OFF gives no reading, so the caller may always pass it. */
        approvedDirty?: ApprovedDirtyFacts;
        /** agent-org#1248: the approved-REVIEW_REQUIRED reading. `enabled` is `health.approvedRequired`'s decision; OFF gives no reading, so the caller may always pass it. */
        approvedRequired?: ApprovedRequiredFacts;
        /** agent-org#1667: the named classed-OUTSIDE pull requests. `enabled` is `reviews.outsideSessionPr`'s decision; OFF gives no reading, so the caller may always pass it. */
        sessionPrOutside?: SessionPrOutsideFact;
    }): Reading[] {
  return [noMergeReading(facts), redPrReading(facts), refusedRowReading(facts),
    primaryReading({ now: facts.now, drift: facts.drift, since: facts.primarySince }),
    ...askedReadings(facts), ...workReadings(facts), ...shapeReadings(facts), ...releaseReadings(facts), ...ledgerReadings(facts), ...approvedReadings(facts)];
}

/**
 * The readings the caller asks for by handing the fact over: the fleet's idle time and waiting, the copies, the overdue rows, the review-gated red PRs
 * and the waits. OMITTED is "does not ask", and an absent fact reads nothing -- a default read would put a signal into every tick test (agent-org#1073).
 * @param facts the tick's read of the project, its repositories and its gate
 * @returns the readings the asked facts carry, in the order the tick reads them
 */
function askedReadings(facts: Parameters<typeof orgHealthReadings>[0]): Reading[] {
  const readings: Reading[] = [];
  if (facts.fleet !== undefined) readings.push(fleetIdleReading({ now: facts.now, fleet: facts.fleet, waiting: facts.waiting ?? null }));
  if (facts.copies !== undefined) readings.push(copyDriftReading({ pairs: facts.copies }));
  if (facts.overdue !== undefined) readings.push(overdueReading({ now: facts.now, ...facts.overdue }));
  if (facts.reviewGated !== undefined) readings.push(reviewGatedUnaskedReading({ now: facts.now, prs: facts.reviewGated }));
  if (facts.waits !== undefined) readings.push(staleWaitReading({ now: facts.now, stale: facts.waits?.stale ?? null }),
    waitWithoutReasonReading({ now: facts.now, bare: facts.waits?.bare ?? null, manual: facts.waits?.manual }));
  return readings;
}

/**
 * The readings of the work's shape: the low pools, the tool agreements, the nodes that cannot strip, and the team access.
 * @param facts the tick's read of the project, its repositories and its gate
 * @returns the readings the asked facts carry, in the order the tick reads them
 */
function workReadings(facts: Parameters<typeof orgHealthReadings>[0]): Reading[] {
  const readings: Reading[] = [];
  if (facts.pools !== undefined) readings.push(poolLowReading({ pools: facts.pools }));
  if (facts.toolAgreement !== undefined) readings.push(toolVersionReading({ agreement: facts.toolAgreement }));
  if (facts.nodeStrips !== undefined) readings.push(nodeCannotStripReading({ fact: facts.nodeStrips }));
  if (facts.teamAccess !== undefined) readings.push(teamAccessReading({ access: facts.teamAccess }));
  return readings;
}

/**
 * The readings of the fleet's shape: the overdue sweeps, the auto-off refusals, the state labels, the board truth, the idle rows with open work and
 * the shelved circle.
 * @param facts the tick's read of the project, its repositories and its gate
 * @returns the readings the asked facts carry, in the order the tick reads them
 */
function shapeReadings(facts: Parameters<typeof orgHealthReadings>[0]): Reading[] {
  const readings: Reading[] = [];
  if (facts.sweeps !== undefined) readings.push(sweepOverdueReading({ now: facts.now, sweeps: facts.sweeps }));
  if (facts.autoOff !== undefined) readings.push(autoOffRefusalReading({ now: facts.now, autoOff: facts.autoOff }));
  if (facts.stateRows !== undefined) readings.push(stateLabelReading({ rows: facts.stateRows, now: facts.now }));
  if (facts.boardTruth !== undefined) readings.push(...boardTruthReadings({ audit: facts.boardTruth, day: isoOf(facts.now).slice(0, 10), offers: facts.boardTruthOffers }));
  if (facts.idle !== undefined) readings.push(idleWithOpenRowsSignal({ idle: facts.idle }));
  if (facts.shelvedCircle !== undefined) readings.push(shelvedCircleReading({ circles: facts.shelvedCircle }));
  return readings;
}

/**
 * The readings of the releases: the release failures (which REPLACE the project-only release-run reading when the caller asks for them -- agent-org#887),
 * the fleet-build incidents, the commits behind main, the class repeats and the milestone clock.
 * @param facts the tick's read of the project, its repositories and its gate
 * @returns the readings the asked facts carry, in the order the tick reads them
 */
function releaseReadings(facts: Parameters<typeof orgHealthReadings>[0]): Reading[] {
  const readings: Reading[] = [];
  // agent-org#887: the per-repository reading REPLACES the project-only one when the caller asks for it (the gate does); a caller that gives only `releaseRuns` still gets the old reading
  if (facts.releaseFailures !== undefined) readings.push(...releaseFailureReadings({ failures: facts.releaseFailures }));
  else if (facts.releaseRuns !== undefined) readings.push(releaseFailedReading({ releaseRuns: facts.releaseRuns }));
  if (facts.fleetBuildIncident !== undefined) readings.push(fleetBuildMixedReading({ now: facts.now, incident: facts.fleetBuildIncident }));
  if (facts.releaseBehind !== undefined) readings.push(...releaseBehindReadings({ now: facts.now, behind: facts.releaseBehind }));
  if (facts.classRepeat !== undefined) readings.push(...classRepeatReadings({ now: facts.now, classRepeat: facts.classRepeat }));
  if (facts.milestoneClock !== undefined) readings.push(milestoneClockReading({ now: facts.now, fact: facts.milestoneClock === null ? null : { ...facts.milestoneClock, endedAt: facts.lastMergedAt } }));
  return readings;
}

/**
 * The readings of the ledgers and the wall: the claim-refusal storm, the required-red reruns on 5xx, the manual reruns, the flag switches, the tick
 * record and the tick wall.
 * @param facts the tick's read of the project, its repositories and its gate
 * @returns the readings the asked facts carry, in the order the tick reads them
 */
function ledgerReadings(facts: Parameters<typeof orgHealthReadings>[0]): Reading[] {
  const readings: Reading[] = [];
  if (facts.claimRefusals !== undefined) readings.push(claimRefusalStormReading({ now: facts.now, refusals: facts.claimRefusals }));
  if (facts.rerunsOn5xx !== undefined) readings.push(requiredRedOn5xxReading({ now: facts.now, reruns: facts.rerunsOn5xx }));
  if (facts.rerunsSeen !== undefined) readings.push(manualRerunsReading({ now: facts.now, seen: facts.rerunsSeen, ledger: facts.rerunsOn5xx ?? null }));
  if (facts.flagSwitches !== undefined) readings.push(flagSwitchReading({ day: isoOf(facts.now).slice(0, 10), ledger: facts.flagSwitches }));
  if (facts.tickRecord !== undefined) readings.push(tickRecordReading({ now: facts.now, state: facts.tickRecord }));
  if (facts.tickHealth !== undefined) readings.push(tickWallReading({ day: isoOf(facts.now).slice(0, 10), health: facts.tickHealth }));
  return readings;
}

/**
 * The readings of the approvals: the approved-DIRTY rows, the approved-REVIEW_REQUIRED rows and the named classed-OUTSIDE pull requests.
 * @param facts the tick's read of the project, its repositories and its gate
 * @returns the readings the asked facts carry, in the order the tick reads them
 */
function approvedReadings(facts: Parameters<typeof orgHealthReadings>[0]): Reading[] {
  const readings: Reading[] = [];
  if (facts.approvedDirty !== undefined) readings.push(...approvedDirtyReadings({ now: facts.now, ...facts.approvedDirty }));
  if (facts.approvedRequired !== undefined) readings.push(...approvedRequiredReadings({ now: facts.now, ...facts.approvedRequired }));
  if (facts.sessionPrOutside !== undefined) readings.push(...sessionPrOutsideReadings({ now: facts.now, ...facts.sessionPrOutside }));
  return readings;
}

/**
 * SIGNAL 22 (#4405, the chairman's ruling): THE FLEET HAS STAYED ON MIXED WINDOWS BUILDS FOR `FLEET_BUILD_MIXED_HOURS`. An OPEN incident issue IS the stopped line: `fleet-watch` files it on the
 * first mismatch, and it is closed only when the fleet reads one build, so an open one over the bound is a fleet that did not move forward. `incident` is {@link readFleetBuildIncidents}' answer,
 * `null` for a refused read, which is unknown and NEVER clear. An incident with no creation time makes the answer unknown unless another trips, as the sibling readings do.
 */
export function fleetBuildMixedReading({ now, incident }: { now: number; incident: FleetBuildIncident[] | null; }): Reading {
  const signal = SIGNALS.FLEET_BUILD_MIXED;
  if (incident === null) return unknown(signal, "the open incident issues could not be read, so whether the fleet is on one Windows build is not known");
  if (incident.length === 0) return clear(signal);
  const dated = incident.map((issue) => ({ issue, openedAt: Date.parse(issue.createdAt) }));
  const over = dated.filter(({ openedAt }) => Number.isFinite(openedAt) && now - openedAt >= FLEET_BUILD_MIXED_HOURS * MS_PER_HOUR).sort((a, b) => a.openedAt - b.openedAt);
  if (over.length === 0) {
    const undated = dated.filter(({ openedAt }) => !Number.isFinite(openedAt));
    return undated.length === 0 ? clear(signal)
      : unknown(signal, `${undated.length} open incident(s) carry no creation time, so how long the fleet has been mixed is not known`);
  }
  const oldest = over[0];
  const named = over.slice(0, MAX_NAMED).map(({ issue, openedAt }) => `#${issue.number} (${boxesBehindOf(issue.title)}, open ${ageText(openedAt, now)})`);
  const more = over.length > MAX_NAMED ? `, and ${over.length - MAX_NAMED} more` : "";
  return { signal, status: "tripped", firstTrippedAt: oldest.openedAt + FLEET_BUILD_MIXED_HOURS * MS_PER_HOUR,
    discriminator: `${signal}@${oldest.issue.number}`,
    detail: `${over.length} build incident(s) have stood open over ${FLEET_BUILD_MIXED_HOURS} h with the fleet still on mixed Windows builds: ${named.join("; ")}${more}` };
}

/**
 * SIGNAL 20 (#4126, child B of #4122): A SECOND CLOSED ROW UNDER ONE `class:<id>` LABEL, WHICH MEANS THE CLASS'S GUARD FAILED. One reading PER CLASS, so each class has its own
 * discriminator and a class whose offer lapses cannot re-key another's. THE DISCRIMINATOR IS THE CLASS AND ITS NEWEST ROW (`class-repeat/<id>@<number>`): the same newest row is the
 * same order, and a THIRD row is a new newest row and a new offer. A closed row stays closed, so the condition never clears on its own and an order for it would be re-sent every
 * two hours; it is therefore TRIPPED only while the newest instance closed within `CLASS_REPEAT_WINDOW_MS` (see there), and is `clear` after, which is what makes it one offer.
 *
 * WHAT IT WILL NOT DO. A label naming no class in the index is `unknown class`, reported by name and in no way a class (a typo must not invent a repeat, and must not hide one: the row
 * stays unread until relabelled). A refused read of the labels or the file is `unknown`, never "no repeats". An OPEN row is not an instance (`readClassRepeat` lists closed rows only).
 * The detail ends with the instance counts of every class read, so "which class has the most" is printed beside the offer.
 */
export function classRepeatReadings({ now, classRepeat }: { now: number; classRepeat: import("../class-repeat.ts").ClassRepeatFact | null; }): Reading[] {
  const signal = SIGNALS.CLASS_REPEAT;
  if (classRepeat === null) return [unknown(signal, "the closed rows labelled class:<id> could not be read, so no class is known to be free of a repeat")];
  if ("unreadable" in classRepeat) return [unknown(signal, `${classRepeat.unreadable}, so no class is known to be free of a repeat`)];
  const ledger = classRepeat.ledger;
  const groups = groupByClass(classRepeat.index, classRepeat.rows, Array.isArray(ledger) ? ledger : []);
  const ledgerGap = ledger === undefined || Array.isArray(ledger) ? [] : [unknown(signal, `${ledger.unreadable}, so no event kind is known to be free of a repeat`)];
  const undated = groups.flatMap((g) => g.rows).filter((row) => row.closedAt === null);
  if (undated.length > 0) return [unknown(signal, `closed row(s) ${[...new Set(undated.map((r) => `#${r.number}`))].join(", ")} carry a class label and no close time, so their order cannot be read`), ...ledgerGap];
  const strangers = groups.filter((g) => g.entry === null);
  const fresh = groups.filter((g) => g.entry !== null && occurrencesOf(g) >= 2 && now - (newestOccurrence(g).at as number) <= CLASS_REPEAT_WINDOW_MS);
  const covered = fresh.filter((g) => rowCovering(classRepeat, g) !== null);
  const tripped = fresh.filter((g) => !covered.includes(g));
  const counts = classCountsText(groups);
  const strangerText = strangers.map((g) => `\`${CLASS_LABEL_PREFIX}${g.id}\` on ${rowsText(g.rows)}`).join("; ");
  const unknownClass = `unknown class (in no way a class, tripping nothing): ${strangerText} (not in ${FAILURE_CLASSES_PATH}: fix the label or add the class)`;
  const beside = [counts, ...(strangers.length > 0 ? [unknownClass] : [])].join("; ");
  if (tripped.length > 0) return [...tripped.map((g) => classRepeatTripped(signal, g, beside, classRepeat.filings?.[g.id])), ...ledgerGap];
  if (strangers.length > 0) return [unknown(signal, unknownClass), ...ledgerGap];
  if (covered.length > 0) return [{ ...clear(signal), detail: covered.map((g) => `class \`${g.id}\` repeated and was filed as ${rowCovering(classRepeat, g)}`).join("; ") }, ...ledgerGap];
  return [clear(signal), ...ledgerGap];
}

/** @returns every class read with its instance count, the most first */
function classCountsText(groups: import("../class-repeat.ts").ClassGroup[]): string {
  const counted = groups.filter((g) => g.entry !== null).sort((a, b) => occurrencesOf(b) - occurrencesOf(a) || a.id.localeCompare(b.id));
  return `instances per class, most first: ${counted.map((g) => `${g.id} ${occurrencesOf(g)}`).join(", ")}`;
}

function classRepeatTripped(signal: string, group: import("../class-repeat.ts").ClassGroup, beside: string, filing?: import("../class-repeat.ts").Filing): Reading {
  const entry = (group.entry as import("../class-repeat.ts").FailureClass);
  const guard = entry.guard ?? `NONE IN FORCE (${entry.guardNote ?? "the index says nothing more"}), so the first thing to fix is that there is no guard`;
  const { at, key } = newestOccurrence(group);
  return { signal, status: "tripped", firstTrippedAt: at, discriminator: `${signal}/${group.id}@${key}`,
    detail: `THE GUARD FAILED: class \`${group.id}\` (${entry.name}) has ${occurrencesText(group)}, and a second occurrence under one class is a repeat. `
      + `Its guard: ${guard}. ${filingText(filing)}${beside}` };
}

/** @returns what the group holds: its closed rows, and its failure-ledger refs when it has any */
function occurrencesText(group: import("../class-repeat.ts").ClassGroup): string {
  if (group.events.length === 0) return `${group.rows.length} closed rows, ${rowsText(group.rows)}, newest first`;
  const rows = group.rows.length === 0 ? "" : `${group.rows.length} closed rows ${rowsText(group.rows)}, newest first; `;
  return `${occurrencesOf(group)} occurrences (${rows}${group.events.length} failure-ledger refs: ${group.events.join(", ")})`;
}

/**
 * SIGNAL: THE PRIMARY MILESTONE HAS OPEN ROWS AND NOTHING CLAIMED OR IN A PULL REQUEST FOR `MILESTONE_CLOCK_MINUTES` (#4231). The outcome clock runs on open PRs and CLAIMED
 * rows, so a milestone whose rows are all unclaimed, parked or date-held had no clock at all: v3 sat that way for hours on 2026-10-08 and the chairman found it. THIS ONE
 * CLOCKS THE MILESTONE AND NOT AN ITEM, and names the oldest open row with its state and whose move it is: the oldest that is not an `epic`, and the oldest epic only when every open row is one (product-manager's ruling on #4231).
 *
 * THE CLOCK STARTS AT THE LATER OF the last claim or pull request ending (`endedAt`) and the milestone's newest row opening: a row filed ten minutes ago has not been idle.
 * EACH REFUSED READ IS TESTED ONLY WHEN IT COULD MATTER, as `noMergeReading` tests its gap first: a start that has not reached the bound is clear whatever the pull-request
 * read says, so a refusal cannot turn a healthy tick into an unknown. Past it, an unread `endedAt` or an unread pull-request list is UNKNOWN: either could be what restarts it.
 *
 * NO PRIMARY MILESTONE IS CLEAR AND SAYS SO, and so is a primary milestone with no open row (nothing to alarm about). TWO marked primary is UNKNOWN: the rule is one at a time,
 * and a clock that picked one would be answering for `ceo`. THE KEY IS THE MILESTONE AND THE NAMED ROW, so a changed named row re-asks and a later tick naming the same one does not.
 *
 * @param input `fact` is `null` for an open-row list that was not read
 * @param input.now the tick's instant, in epoch milliseconds
 * @param input.fact the primary milestone's rows and the pull requests that close them, with when the last claim or PR ended; `null` for an open-row list that was not read
 */
export function milestoneClockReading({ now, fact }: { now: number; fact: MilestoneClockFact | null; }): Reading {
  const signal = SIGNALS.MILESTONE_CLOCK;
  if (fact === null) return unknown(signal, "the open rows could not be read, so the primary milestone's rows are not known");
  if (fact.primaries.length > 1) {
    return unknown(signal, `milestones ${fact.primaries.map((m) => m.number).join(" and ")} are all marked \`Primary: yes\`: the rule is one at a time, so the clock does not choose`);
  }
  const [primary] = fact.primaries;
  if (primary === undefined) {
    return { signal, status: "clear", detail: "no open row belongs to a milestone marked `Primary: yes` (none is marked, or the marked one has no open row)" };
  }
  if (fact.rows.length === 0) return { signal, status: "clear", detail: `milestone ${primary.number} has no open row` };
  if (fact.rows.some((r) => r.claimed)) return clear(signal);
  if (fact.rows.some((r) => r.createdAt === null)) return unknown(signal, `a row of milestone ${primary.number} carries no creation time, so when it opened is not known`);
  const rowsOpened = Math.max(...fact.rows.map((r) => (r.createdAt as number)));
  const bound = MILESTONE_CLOCK_MINUTES * MS_PER_MINUTE;
  if (now - rowsOpened < bound) return clear(signal);
  if (fact.endedAt === null) return unknown(signal, `milestone ${primary.number} has been unclaimed since its newest row opened, but when the last claim or pull request ended was not read`);
  const since = Math.max(rowsOpened, fact.endedAt);
  if (now - since < bound) return clear(signal);
  if (fact.prsClose === null) return unknown(signal, `milestone ${primary.number} looks idle, but the open pull requests could not be read`);
  const owned = new Set(fact.rows.map((r) => r.number));
  if (fact.prsClose.some((n) => owned.has(n))) return clear(signal);
  const byAge = [...fact.rows].sort((a, b) => (a.createdAt as number) - (b.createdAt as number) || a.number - b.number);
  const oldest = byAge.find((row) => row.epic !== true) ?? byAge[0]; // an epic is a container, not the next move: named only when every open row is one
  const tripAt = since + bound;
  return { signal, status: "tripped", firstTrippedAt: tripAt, discriminator: `${signal}/${primary.number}@${oldest.number}`,
    detail: `milestone ${primary.number} (${primary.title}) has ${fact.rows.length} open row(s) and none is claimed or in a pull request for ${ageText(since, now)} (since ${isoOf(since)}, bound `
      + `${MILESTONE_CLOCK_MINUTES} min). The oldest open row is #${oldest.number}, ${oldest.state}; the next move is owed by ${oldest.owes}` };
}
export const STANDARD_MACHINERY_SIGNALS: readonly string[] = Object.freeze(Object.values(MACHINERY_SIGNALS));
/** The signals no source in this tool reads yet: recorded as `null` every tick, so a change that names one is told it is UNKNOWN and not that it passed. */
export const UNSOURCED_MACHINERY_SIGNALS: readonly string[] = Object.freeze([MACHINERY_SIGNALS.INCIDENTS_NOT_REAL, MACHINERY_SIGNALS.RATE_LIMIT_REFUSALS]);

