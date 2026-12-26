import { openIncidentsOf } from "../ticket-port/open-incidents.ts";
import { factOf, isUnreadable, readOrNull } from "../lib/unreadable.ts";
import type { Unreadable } from "../lib/unreadable.types.ts";
import { repositoryVerdict } from "../trunk/release-behind-main.ts";
import { FIRST_READERS, FLEET_BUILD_INCIDENT_LINE, FLEET_BUILD_MIXED_HOURS, MAX_NAMED, MAX_REASON_CHARS, MILESTONE_CLOCK_MINUTES, MS_PER_HOUR, MS_PER_MINUTE, OFFERED_TO, SIGNALS, ageText, clear, isoOf, noMergeReading, unknown } from "./thresholds.ts";
import type { Reading } from "./index.types.ts";
import type { DatedIncident, FleetBuildIncident, FleetBuildMixedInput, IdleClockInput, MilestoneClockInput, OpenRowsClockInput, OrgHealthFacts, OrgHealthOrder, OverdueIncidentsInput, ReleaseBehindInput, TickIo, FleetIncidentRunner, WaitFactsRead } from "./fleet-build-readings.types.ts";
import { autoOffRefusalReading, fleetIdleReading, overdueReading, primaryReading, readAutoOffRefusal, redPrReading, refusedRowReading, reviewGatedUnaskedReading, staleWaitReading, waitWithoutReasonReading } from "./overdue-readings.ts";
import { boardTruthReadings, idleWithOpenRowsSignal, nodeCannotStripReading, shelvedCircleReading, stateLabelReading, teamAccessReading, toolVersionReading } from "./board-truth-and-access-readings.ts";
import type { CopyPair } from "./board-truth-and-access-readings.types.ts";
import { copyDriftReading, readDeclaredCopies, releaseFailedReading, releaseFailureReadings, sweepOverdueReading } from "./sweep-readings.ts";
import { claimRefusalStormReading, flagSwitchReading, manualRerunsReading, readClaimRefusals, requiredRedOn5xxReading, tickRecordReading, tickWallReading } from "./claim-and-tick-readings.ts";
import { MACHINERY_SIGNALS, approvedDirtyReadings, approvedRequiredReadings, poolLowReading, sessionPrOutsideReadings } from "./hold-and-rerun-readings.ts";
export type { CanarySample, CanaryState, FlagRecord, SignalReading } from "../ticket-mode/seat-prompt/canary-state.types.ts";
export { emptyCanaryState, machineryFlagOn, parseCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";
import { REMEDY } from "./org-health-remedies.ts";
import { boardTruthPairOffers, realBoardTruthPairIo } from "./board-truth-pairs.ts";
export { boardTruthPairOffers, realBoardTruthPairIo } from "./board-truth-pairs.ts";
import { classRepeatReadings } from "./class-repeat-readings.ts";
export { classRepeatReadings } from "./class-repeat-readings.ts";


/**
 * The open issues labelled `incident` in `repo`, from one REST call on the core pool, kept when their body carries
 * {@link FLEET_BUILD_INCIDENT_LINE} on a line of its own. A pull request is not an incident and is dropped.
 * `null` is a refused or unparseable list, a stated unknown and never "no incident".
 * @param run the runner that makes the `gh` call from its arguments
 * @param repository the repository whose incidents are read
 */
export function readFleetBuildIncidents(run: FleetIncidentRunner, repository: string): FleetBuildIncident[] | null {
  const issues = openIncidentsOf(repository, run);
  if (issues === null) return null;
  return issues.filter((issue) => typeof issue.body === "string" && issue.body.split(/\r?\n/).some((line) => line.trim() === FLEET_BUILD_INCIDENT_LINE))
    .map(({ number, title, createdAt }) => ({ number, title, createdAt }));
}

/**
 * The box count the incident's title names (`Mixed Windows build across the fleet: <n> boxes behind <target>`), as the reading says it.
 * @param title the incident's title
 */
const boxesBehindOf = (title: string): string => {
  const count = /(\d+) boxes? behind/.exec(title);
  return count ? `${count[1]} boxes behind` : "box count not in its title";
};



/**
 * @param signal the signal that tripped
 * @returns who is ordered: the signal's first reader if it has one, then `ceo`, who takes every signal
 */
const readersOf = (signal: string): string[] => {
  const first = FIRST_READERS[signal];
  return [...(first ? [first] : []), OFFERED_TO];
};


/**
 * Says each unknown reading on stderr and returns the orders. It never throws: a detector that can crash the gate stops every order behind it.
 * The copies are read here, from disk, when the caller gives none, so a leaf that reads them keeps `work-gate.ts` out of it.
 * @param facts the tick's facts
 * @param io what the tick reads and writes through, each part defaulted
 * @param io.log where the lines go, stderr by default
 * @param io.readCopies reads the declared copies from disk
 * @param io.readAutoOff reads the auto-off refusal state
 * @param io.readRefusals reads the claim refusals
 * @param io.boardTruthIo the board truth pairs' state files
 * @param io.onBoardTruthOffers told the board truth offer count, for the canary
 */
export function orgHealthTick(facts: Parameters<typeof orgHealthReadings>[0], { log = (line) => process.stderr.write(line), readCopies = () => readDeclaredCopies(), readAutoOff = () => readAutoOffRefusal(), readRefusals = () => readClaimRefusals(), boardTruthIo = realBoardTruthPairIo(), onBoardTruthOffers }: Partial<TickIo> = {}) {
  try {
    return tickOrders(facts, { log, readCopies, readAutoOff, readRefusals, boardTruthIo, onBoardTruthOffers });
  } catch (error) {
    log(`org-health: could not run (${String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, MAX_REASON_CHARS)}) -- no order this tick.\n`);
    return [];
  }
}


/**
 * Logs each unknown reading and returns the orders. Only unknowns are written: a tripped signal's report is its order, and a line written every tick for a standing condition would be offered by `repeating-lines.ts` as a fault of its own.
 * The canary's count is handed up and not returned, so the orders stay what they were.
 * @param facts the tick's facts
 * @param io what the tick reads and writes through
 */
function tickOrders(facts: Parameters<typeof orgHealthReadings>[0], io: TickIo) {
  const { log, onBoardTruthOffers } = io;
  const readings = tickReadings(facts, io);
  for (const r of readings) if (r.status === "unknown") log(`org-health: ${r.signal} UNKNOWN -- ${r.detail}; it is not read as clear.\n`);
  onBoardTruthOffers?.(boardTruthOfferCount(readings));
  return orgHealthOrders(readings);
}

function tickReadings(facts: Parameters<typeof orgHealthReadings>[0], { log, readCopies, readAutoOff, readRefusals, boardTruthIo }: TickIo): Reading[] {
  const copies = facts.copies === undefined ? copiesToCompare(readCopies()) : facts.copies;
  const autoOff = facts.autoOff === undefined ? readAutoOff() : facts.autoOff;
  const claimRefusals = facts.claimRefusals === undefined ? factOf(readRefusals(), "the claim refusals") : facts.claimRefusals;
  const boardTruthOffers = facts.boardTruth === undefined ? undefined : boardTruthPairOffers({ audit: readOrNull(facts.boardTruth), now: facts.now, io: boardTruthIo, log });
  return orgHealthReadings({ ...facts, autoOff, claimRefusals, ...(copies === undefined ? {} : { copies }), ...(boardTruthOffers === undefined ? {} : { boardTruthOffers }) });
}

/**
 * The offers the board truth signal made this tick, for the canary: its tripped readings, one per offer (or one for the set-keyed order).
 * `null` when the signal was not read at all or any of its readings is unknown: an unread board is never zero offers.
 * @param readings this tick's readings
 */
export function boardTruthOfferCount(readings: Reading[]): number | null {
  const truth = readings.filter((r) => r.signal === SIGNALS.BOARD_TRUTH);
  if (truth.length === 0 || truth.some((r) => r.status === "unknown")) return null;
  return truth.filter((r) => r.status === "tripped").length;
}


/**
 * A tree that holds copy headers but NONE of their originals is an extracted tool, not a product checkout, and there is nothing to
 * compare it against: no reading, which is not "clear" and not "unknown" (a stated unknown here would repeat every tick forever).
 * @param pairs the declared copy pairs, `null` for a read that could not run
 */
function copiesToCompare(pairs: CopyPair[] | null): CopyPair[] | Unreadable | undefined {
  if (pairs === null) return { unreadable: "the declared copies" };
  if (pairs.length > 0 && pairs.every((pair) => pair.originalText === null)) return undefined;
  return pairs;
}

/**
 * ONE ORDER PER TRIPPED SIGNAL, to `ceo` (and to the signal's first reader where `FIRST_READERS` names one), the numbers in the prompt. THE PROMPT CARRIES THE OTHER TRIPPED SIGNALS, because a
 * session is delivered one order per tick (`repeating-lines.ts`' reason). An unknown or clear reading emits nothing here, and an incident-only reading is raised as an incident and orders no one.
 * @param readings every reading the tick made
 */
export function orgHealthOrders(readings: Reading[]): OrgHealthOrder[] {
  const tripped = readings.filter((r) => r.status === "tripped" && r.incidentOnly !== true);
  return tripped.flatMap((reading) => readersOf(reading.signal).map((session) => orgHealthOrder(session, reading, tripped)));
}

function orgHealthOrder(session: string, reading: Reading, tripped: Reading[]): OrgHealthOrder {
  return {
    session,
    cause: "org-health",
    subject: reading.signal,
    discriminator: (reading.discriminator as string),
    prompt: orgHealthPrompt(reading, tripped),
    causeKey: `${session}/org-health/${reading.discriminator}`,
  };
}

function orgHealthPrompt(reading: Reading, tripped: Reading[]): string {
  const others = tripped.filter((o) => o !== reading).map((o) => o.signal);
  const when = reading.firstTrippedAt ? ` It first tripped at ${isoOf(reading.firstTrippedAt)}.` : "";
  return `ORG HEALTH: \`${reading.signal}\` HAS TRIPPED. ${reading.detail}.${when}\n${REMEDY[reading.signal]}\n`
    + "This is asked because the org fixes what it is told about and does not look (the chairman, 2026-10-01): leave the place "
    + "better than you found it, and say on #928 what you found and did. It holds for two hours unchanged and stops when the "
    + `condition clears.${others.length > 0 ? `\nALSO TRIPPED (${others.length}): ${others.join(", ")}.` : ""}`;
}


/**
 * The readings, in a fixed order. An OMITTED fact is "this caller does not ask", which is silent; `{ unreadable }` is "asked and refused", which is a stated unknown.
 * The two must not share a value, or a gate that never wired the fleet read would log an unknown every tick for a fault nobody can fix from the log.
 * The order-stall reading is the waker's and rides `orderStallOrders`.
 * A default read of the project's declarations would put a signal into 25 tests that assert a tick's exact orders, so the live gate hands over the flag switches, the tick record and the reruns.
 * A poll host stamps no sweeps, so the live gate asks for them only on a webhook host. An OFF `enabled` gives no reading, so the caller may always pass the approved readings.
 * @param facts the tick's facts, each one read by the caller or omitted
 * @param facts.now the tick's instant, in epoch milliseconds
 * @param facts.lastMergedAt the time of the last merge, `null` when it could not be read
 * @param facts.lastMergedIn the repository that merge was in, named in the detail when the caller knows it
 * @param facts.work what could have merged: the green unheld PRs and the claimable Ready rows, `null` when it could not be read
 * @param facts.redPrs the open PRs whose required check has settled red, `null` for a refused read
 * @param facts.reviewGated the review-gated red PRs and whether each was asked; OMITTED is "does not ask", `{ unreadable }` a refused read
 * @param facts.refusals the refused Ready rows, each with its reason and how many ticks it was refused, `null` when the counter was not read
 * @param facts.drift the primary checkout's drift from `origin/main` -- behind, ahead and dirty -- `null` when the primary could not be asked
 * @param facts.primarySince the time the primary's staleness is measured from, `null` when the drift carried nothing to date it by
 * @param facts.fleet the fleet's 24 h capture count and its last capture, `{ unreadable }` a read refused or never made and never "idle"
 * @param facts.waiting the fleet-gated rows and lab jobs waiting, riding the fleet reading
 * @param facts.copies the declared copy/original pairs whose texts are compared, `{ unreadable }` for a read that could not run
 * @param facts.overdue the overdue clock's items and unread reads, OMITTED when the caller does not ask
 * @param facts.overdue.items the overdue candidates, `null` for a refused PR read
 * @param facts.overdue.unread the other reads the clock needed and was refused (the rows)
 * @param facts.waits the stale and reasonless waits and how many waits are manual, OMITTED when the caller does not ask
 * @param facts.sweeps each declared repository's last whole read; OMITTED is "does not ask"
 * @param facts.pools the API budgets the tick read, `{ unreadable }` when none was
 * @param facts.toolAgreement `readToolAgreement()`'s answer, OMITTED when the caller does not ask
 * @param facts.nodeStrips the host's `node` strips-types facts; `undefined` when the caller does not ask, `null` when the read was refused
 * @param facts.teamAccess `readTeamAccess()`'s answer, OMITTED when the project declares none
 * @param facts.autoOff `readAutoOffRefusal()`'s answer, which the tick reads itself when the caller gives none
 * @param facts.stateRows the open rows the tick already read, `null` for a refused read and OMITTED when the caller does not ask
 * @param facts.idle `idleWithOpenRowsReading`'s answer over the rows the tick already read, OMITTED when the caller does not ask
 * @param facts.shelvedCircle `shelvedCircles`' answer over the shelving list and the tick's pull requests, `{ unreadable }` for a refused read
 * @param facts.releaseRuns `readReleaseRuns()`'s answer, `{ unreadable }` for a refused read and OMITTED when the caller does not ask
 * @param facts.releaseFailures `readReleaseFailures()`'s answer, one entry per repository the org releases; given, it replaces `releaseRuns`' reading
 * @param facts.fleetBuildIncident the open fleet build incident issues, `{ unreadable }` for a refused read, which is unknown and never clear
 * @param facts.releaseBehind the release-behind-main facts per repository; a repository whose read was refused is unknown
 * @param facts.boardTruth `boardTruthAudit`'s answer over the rows the tick already read, `{ unreadable }` for a refused read
 * @param facts.boardTruthOffers the pairs offered this tick when `BOARD_TRUTH_PAIR_FLAG` is on; OMITTED keeps the set-keyed reading
 * @param facts.classRepeat `readClassRepeat()`'s answer, `null` or `{ unreadable }` for a refused read
 * @param facts.milestoneClock the primary milestone's rows and the pull requests that close them, `{ unreadable }` for a refused open-row read
 * @param facts.claimRefusals `readClaimRefusals()`'s answer, which the tick reads itself when the caller gives none
 * @param facts.rerunsOn5xx `readRerunsOn5xx()`'s answer, `null` for an unreadable ledger and OMITTED when the caller does not ask
 * @param facts.rerunsSeen the reruns the code host shows, `null` for a refused read; read with `rerunsOn5xx`
 * @param facts.flagSwitches `readFlagLedger()`'s answer, `null` for a refused read, and the live gate hands it over
 * @param facts.tickRecord the tick record's state file as `readTickRecordState` reads it; OMITTED when the caller does not ask
 * @param facts.tickHealth the tick wall's p50/p95 and the `tick-overran` wakes of the last 24 h; `{ unreadable }` is a cost file that could not be read
 * @param facts.approvedDirty the approved-DIRTY readings; `enabled` is `health.approvedDirty`'s decision
 * @param facts.approvedRequired the approved-REVIEW_REQUIRED reading; `enabled` is `health.approvedRequired`'s decision
 * @param facts.sessionPrOutside the named classed-OUTSIDE pull requests; `enabled` is `reviews.outsideSessionPr`'s decision
 */
export function orgHealthReadings(facts: OrgHealthFacts): Reading[] {
  return [noMergeReading({ now: facts.now, lastMergedAt: facts.lastMergedAt, lastMergedIn: facts.lastMergedIn ?? null, work: facts.work }), redPrReading(facts), refusedRowReading(facts),
    primaryReading({ now: facts.now, drift: facts.drift, since: facts.primarySince }),
    ...askedReadings(facts), ...workReadings(facts), ...shapeReadings(facts), ...releaseReadings(facts), ...ledgerReadings(facts), ...approvedReadings(facts)];
}

/**
 * The readings the caller asks for by handing the fact over: the fleet's idle time and waiting, the copies, the overdue rows, the review-gated red PRs
 * and the waits. OMITTED is "does not ask", and an absent fact reads nothing: a default read would put a signal into every tick test.
 * @param facts the tick's read of the project, its repositories and its gate
 * @returns the readings the asked facts carry, in the order the tick reads them
 */
function askedReadings(facts: Parameters<typeof orgHealthReadings>[0]): Reading[] {
  const readings: Reading[] = [];
  if (facts.fleet !== undefined) readings.push(fleetIdleReading({ now: facts.now, fleet: readOrNull(facts.fleet), waiting: facts.waiting ?? null }));
  if (facts.copies !== undefined) readings.push(copyDriftReading({ pairs: readOrNull(facts.copies) }));
  if (facts.overdue !== undefined) readings.push(overdueReading({ now: facts.now, ...facts.overdue }));
  if (facts.reviewGated !== undefined) readings.push(reviewGatedUnaskedReading({ now: facts.now, prs: readOrNull(facts.reviewGated) }));
  if (facts.waits !== undefined) readings.push(...waitReadings(facts.now, readOrNull(facts.waits)));
  return readings;
}

/**
 * The readings of the waits: the stale ones and the ones that give no reason.
 * @param now the tick's instant, in epoch milliseconds
 * @param waits the waits, `null` for a refused read
 */
function waitReadings(now: number, waits: WaitFactsRead | null): Reading[] {
  return [staleWaitReading({ now, stale: waits?.stale ?? null }), waitWithoutReasonReading({ now, bare: waits?.bare ?? null, manual: waits?.manual })];
}

/**
 * The readings of the work's shape: the low pools, the tool agreements, the nodes that cannot strip, and the team access.
 * @param facts the tick's read of the project, its repositories and its gate
 * @returns the readings the asked facts carry, in the order the tick reads them
 */
function workReadings(facts: Parameters<typeof orgHealthReadings>[0]): Reading[] {
  const readings: Reading[] = [];
  if (facts.pools !== undefined) readings.push(poolLowReading({ pools: readOrNull(facts.pools) }));
  if (facts.toolAgreement !== undefined) readings.push(toolVersionReading({ agreement: readOrNull(facts.toolAgreement) }));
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
  if (facts.boardTruth !== undefined) readings.push(...boardTruthReadings({ audit: readOrNull(facts.boardTruth), day: isoOf(facts.now).slice(0, 10), offers: facts.boardTruthOffers }));
  if (facts.idle !== undefined) readings.push(idleWithOpenRowsSignal({ idle: facts.idle }));
  if (facts.shelvedCircle !== undefined) readings.push(shelvedCircleReading({ circles: readOrNull(facts.shelvedCircle) }));
  return readings;
}

/**
 * The readings of the releases: the release failures (which REPLACE the project-only release-run reading when the caller asks for them, and a caller that gives only `releaseRuns` still gets that reading),
 * the fleet-build incidents, the commits behind main, the class repeats and the milestone clock.
 * @param facts the tick's read of the project, its repositories and its gate
 * @returns the readings the asked facts carry, in the order the tick reads them
 */
function releaseReadings(facts: Parameters<typeof orgHealthReadings>[0]): Reading[] {
  const readings: Reading[] = [];
  if (facts.releaseFailures !== undefined) readings.push(...releaseFailureReadings({ failures: readOrNull(facts.releaseFailures) }));
  else if (facts.releaseRuns !== undefined) readings.push(releaseFailedReading({ releaseRuns: readOrNull(facts.releaseRuns) }));
  if (facts.fleetBuildIncident !== undefined) readings.push(fleetBuildMixedReading({ now: facts.now, incident: readOrNull(facts.fleetBuildIncident) }));
  if (facts.releaseBehind !== undefined) readings.push(...releaseBehindReadings({ now: facts.now, behind: readOrNull(facts.releaseBehind) }));
  if (facts.classRepeat !== undefined) readings.push(...classRepeatReadings({ now: facts.now, classRepeat: facts.classRepeat }));
  if (facts.milestoneClock !== undefined) readings.push(milestoneClockReading({ now: facts.now, fact: isUnreadable(facts.milestoneClock) ? null : { ...facts.milestoneClock, endedAt: facts.lastMergedAt } }));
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
  if (facts.claimRefusals !== undefined) readings.push(claimRefusalStormReading({ now: facts.now, refusals: readOrNull(facts.claimRefusals) }));
  if (facts.rerunsOn5xx !== undefined) readings.push(requiredRedOn5xxReading({ now: facts.now, reruns: facts.rerunsOn5xx }));
  if (facts.rerunsSeen !== undefined) readings.push(manualRerunsReading({ now: facts.now, seen: facts.rerunsSeen, ledger: facts.rerunsOn5xx ?? null }));
  if (facts.flagSwitches !== undefined) readings.push(flagSwitchReading({ day: isoOf(facts.now).slice(0, 10), ledger: facts.flagSwitches }));
  if (facts.tickRecord !== undefined) readings.push(tickRecordReading({ now: facts.now, state: facts.tickRecord }));
  if (facts.tickHealth !== undefined) readings.push(tickWallReading({ day: isoOf(facts.now).slice(0, 10), health: readOrNull(facts.tickHealth) }));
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
 * The fleet has stayed on mixed Windows builds for `FLEET_BUILD_MIXED_HOURS`. An open incident issue is the stopped line: `fleet-watch` files it on the
 * first mismatch, and it is closed only when the fleet reads one build, so an open one over the bound is a fleet that did not move forward. `incident` is {@link readFleetBuildIncidents}' answer,
 * `null` for a refused read, which is unknown and NEVER clear. An incident with no creation time makes the answer unknown unless another trips, as the sibling readings do.
 * @param input the tick's instant and the open incident issues
 * @param input.now the tick's instant, in epoch milliseconds
 * @param input.incident the open incident issues, `null` for a refused read
 */
export function fleetBuildMixedReading({ now, incident }: FleetBuildMixedInput): Reading {
  const signal = SIGNALS.FLEET_BUILD_MIXED;
  if (incident === null) return unknown(signal, "the open incident issues could not be read, so whether the fleet is on one Windows build is not known");
  if (incident.length === 0) return clear(signal);
  const dated = incident.map((issue) => ({ issue, openedAt: Date.parse(issue.createdAt) }));
  const over = dated.filter(({ openedAt }) => Number.isFinite(openedAt) && now - openedAt >= FLEET_BUILD_MIXED_HOURS * MS_PER_HOUR).toSorted((a, b) => a.openedAt - b.openedAt);
  if (over.length === 0) return undatedIncidentsReading(signal, dated);
  return overdueIncidentsReading({ signal, now, over });
}

function undatedIncidentsReading(signal: string, dated: DatedIncident[]): Reading {
  const undated = dated.filter(({ openedAt }) => !Number.isFinite(openedAt));
  return undated.length === 0 ? clear(signal)
    : unknown(signal, `${undated.length} open incident(s) carry no creation time, so how long the fleet has been mixed is not known`);
}

function overdueIncidentsReading({ signal, now, over }: OverdueIncidentsInput): Reading {
  const oldest = over[0];
  const named = over.slice(0, MAX_NAMED).map(({ issue, openedAt }) => `#${issue.number} (${boxesBehindOf(issue.title)}, open ${ageText(openedAt, now)})`);
  const more = over.length > MAX_NAMED ? `, and ${over.length - MAX_NAMED} more` : "";
  return { signal, status: "tripped", firstTrippedAt: oldest.openedAt + FLEET_BUILD_MIXED_HOURS * MS_PER_HOUR,
    discriminator: `${signal}@${oldest.issue.number}`,
    detail: `${over.length} build incident(s) have stood open over ${FLEET_BUILD_MIXED_HOURS} h with the fleet still on mixed Windows builds: ${named.join("; ")}${more}` };
}

/**
 * A DORA repository's `main` holds a shipped-path commit that no release carries, and the oldest is over 24 hours old. Beside
 * `release-run-failed`, which sees a release that ran and failed, this sees one that never started. ONE READING PER TRIPPED REPOSITORY, each with its own discriminator
 * (`release-behind-main@<repo>@<oldest sha>`), so a later commit does not re-raise it and one repository's order does not re-key another's. The verdicts are `release-behind-main.ts`'s.
 * A repository whose read was refused is UNKNOWN, never clear, and its being unknown does not hide another's trip: a trip and the unknowns are both returned.
 * @param input the tick's instant and each repository's release-behind fact
 * @param input.now the tick's instant, in epoch milliseconds
 * @param input.behind each repository's release-behind fact, `null` when the repositories could not be listed
 */
export function releaseBehindReadings({ now, behind }: ReleaseBehindInput): Reading[] {
  const signal = SIGNALS.RELEASE_BEHIND_MAIN;
  if (behind === null) return [unknown(signal, "the dora repositories could not be listed, so no repository is known to be level with its releases")];
  const verdicts = behind.map((fact) => repositoryVerdict(fact, now));
  const tripped = verdicts.filter((v) => v.verdict === "tripped")
    .map((v) => ({ signal, status: ("tripped" as const), firstTrippedAt: v.firstTrippedAt, discriminator: `${signal}@${v.discriminator}`, detail: v.detail }));
  const unread = verdicts.filter((v) => v.verdict === "unknown");
  const unreadReading = unread.length === 0 ? [] : [unknown(signal, `${unread.map((v) => v.detail).join("; ")}, so those repositories are not known to be level with their releases`)];
  return tripped.length === 0 && unread.length === 0 ? [{ ...clear(signal), detail: verdicts.map((v) => v.detail).join("; ") }] : [...tripped, ...unreadReading];
}

/**
 * THE PRIMARY MILESTONE HAS OPEN ROWS AND NOTHING CLAIMED OR IN A PULL REQUEST FOR `MILESTONE_CLOCK_MINUTES`. The outcome clock runs on open PRs and CLAIMED
 * rows, so a milestone whose rows are all unclaimed, parked or date-held had no clock at all. THIS ONE
 * CLOCKS THE MILESTONE AND NOT AN ITEM, and names the oldest open row with its state and whose move it is: the oldest that is not an `epic`, and the oldest epic only when every open row is one.
 * An epic is a container, not the next move, so it is named only when every open row is one.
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
export function milestoneClockReading({ now, fact }: MilestoneClockInput): Reading {
  const signal = SIGNALS.MILESTONE_CLOCK;
  if (fact === null) return unknown(signal, "the open rows could not be read, so the primary milestone's rows are not known");
  if (fact.primaries.length > 1) {
    return unknown(signal, `milestones ${fact.primaries.map((m) => m.number).join(" and ")} are all marked \`Primary: yes\`: the rule is one at a time, so the clock does not choose`);
  }
  const [primary] = fact.primaries;
  if (primary === undefined) {
    return { signal, status: "clear", detail: "no open row belongs to a milestone marked `Primary: yes` (none is marked, or the marked one has no open row)" };
  }
  return openRowsClockReading({ signal, now, primary, fact });
}

function openRowsClockReading({ signal, now, primary, fact }: OpenRowsClockInput): Reading {
  if (fact.rows.length === 0) return { signal, status: "clear", detail: `milestone ${primary.number} has no open row` };
  if (fact.rows.some((r) => r.claimed)) return clear(signal);
  if (fact.rows.some((r) => r.createdAt === null)) return unknown(signal, `a row of milestone ${primary.number} carries no creation time, so when it opened is not known`);
  const rowsOpened = Math.max(...fact.rows.map((r) => (r.createdAt as number)));
  const bound = MILESTONE_CLOCK_MINUTES * MS_PER_MINUTE;
  if (now - rowsOpened < bound) return clear(signal);
  if (fact.endedAt === null) return unknown(signal, `milestone ${primary.number} has been unclaimed since its newest row opened, but when the last claim or pull request ended was not read`);
  const since = Math.max(rowsOpened, fact.endedAt);
  if (now - since < bound) return clear(signal);
  return idleClockReading({ signal, now, primary, fact, since, bound });
}

function idleClockReading({ signal, now, primary, fact, since, bound }: IdleClockInput): Reading {
  if (fact.prsClose === null) return unknown(signal, `milestone ${primary.number} looks idle, but the open pull requests could not be read`);
  const owned = new Set(fact.rows.map((r) => r.number));
  if (fact.prsClose.some((n) => owned.has(n))) return clear(signal);
  const byAge = [...fact.rows].toSorted((a, b) => (a.createdAt as number) - (b.createdAt as number) || a.number - b.number);
  const oldest = byAge.find((row) => row.epic !== true) ?? byAge[0];
  const tripAt = since + bound;
  return { signal, status: "tripped", firstTrippedAt: tripAt, discriminator: `${signal}/${primary.number}@${oldest.number}`,
    detail: `milestone ${primary.number} (${primary.title}) has ${fact.rows.length} open row(s) and none is claimed or in a pull request for ${ageText(since, now)} (since ${isoOf(since)}, bound `
      + `${MILESTONE_CLOCK_MINUTES} min). The oldest open row is #${oldest.number}, ${oldest.state}; the next move is owed by ${oldest.owes}` };
}
export const STANDARD_MACHINERY_SIGNALS: readonly string[] = Object.freeze(Object.values(MACHINERY_SIGNALS));
/** The signals no source in this tool reads yet: recorded as `null` every tick, so a change that names one is told it is UNKNOWN and not that it passed. */
export const UNSOURCED_MACHINERY_SIGNALS: readonly string[] = Object.freeze([MACHINERY_SIGNALS.INCIDENTS_NOT_REAL, MACHINERY_SIGNALS.RATE_LIMIT_REFUSALS]);

