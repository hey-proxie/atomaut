/**
 * This file imports from `work-gate.ts`, a cycle that is safe while nothing here reads an imported binding at load time.
 * `work-gate.ts` re-exports every name this file exports that it exported before.
 * `withChecksPending` stayed in `work-gate.ts`: it reads the PR rollup, and `org-health.test.ts` enlists any file that does.
 */
import { labelsOf, REVIEWER_STATE_DIR } from "./vocabulary.ts";
import { REPO_CHECKOUT, systemctlRun, readMergedPrs, readElsewherePrs } from "./reads.ts";
import { openBlockers } from "./causes/rows-amended.ts";
import { withChecksPending } from "./reads/read-memo-and-exit.ts";
import { familyNumber } from "../arm-pr.ts";
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { gitRun, readJsonObject, STALL_STATE_FILE, claimFactsFrom, readClaim, readLabelEvents, Unreadable, withRedChecks } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { pathExists, statMtime, readStallState, writeStallState, writeJsonObject, nextStallState, claimStalledOrders, readHerdrRestart, nudgeDeliveredAt, nudgeKey, closedClaimOrders, restartNotices, recordStalledNudges, AGENT_SESSIONS_FILE } from "../claims/claim-stall.ts";
import { subjectMention, subjectRef } from "../review/review-attribution.ts";
import { claimRecordOf } from "../claims/claim-record.ts";
import { idleClaimantReading, verifiedCloseOrder, type VerifiedCloseOrder } from "../claims/idle-claimant.ts";
import { FAILURE_LEDGER_FILE } from "../failure-ledger.ts";
import { readAgents, readAgentSessions } from "../herdr-agents.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL, SESSION_PREFIX } from "../project-vocabulary.ts";
import { waitingOn, fleetWaitingOn, describeWaiting, answersOwedBy } from "../waiting-condition.ts";
import { declaredWaitsOf, waitItemOf, conditionHolds, type WaitFacts } from "../wait-condition.ts";
import { WORKER_STATE_DIR, readDeclarations, lastDeliveredTo, declarationReading } from "../worker-state.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { CANARY_STATE_FILE } from "../org-health/claim-and-tick-readings.ts";
import { DEFAULT_CANARY_OPTIONS } from "../org-health.ts";
import { machineryFlagOn, parseCanaryState, type CanaryState } from "../org-health/fleet-build-readings.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { attempt } from "../lib/attempt.ts";

/**
 * What the live tick reads the host with. `labelEvents` (#4789) is the tracker's row history, so a merge counts only from when THIS session's label
 * was added; without it a hand-started engineer inherits the previous holder's merged pull request. #612 reads the same history for the stall clock,
 * so without it a hand-started engineer is nudged at its first tick.
 */
export const LIVE_HOST_READS: import("../claim-stall/stall-causes-and-claim-readings.ts").HostReads = { git: gitRun, exists: pathExists, mtime: statMtime,
  labelEvents: (row: number) => readLabelEvents(row, homeProjectDeclaration().tracker[0].repo) };

/**
 * What a claim's holder has DONE, as plain data: the times
 * of the claim and of the holder's newest comment, commit and push, the pull requests that are the claim's own (`ownsPr`, in every tracked repository) and the
 * merge of one since the claim. Data and not `ClaimFacts`, whose `file` and `work` are thunks that a Map in `decide`'s arguments could not carry through the shadow tap
 */
export type ClaimMoves = { claimedAt: number, comment: number | null, commit: number | null, push: number | null,
  openPrs: { createdAt?: string, labels?: ({ name?: string } | string)[], number?: number, repoKey?: string, reviewDecision?: string | null,
  checksPending?: boolean }[], mergedAt: number | null };

/**
 * Every claimed row's moves, and for the rows whose facts could not be
 * built the reason (`skipped`): a row in neither is one this tick did not evaluate at all
 */
export type ClaimFactsOfTick = { moves: Map<number, ClaimMoves>, skipped: Map<number, string> };

/** `null` is a tick that evaluated NO claim (a refused read), never "no claims" */
export type OnClaimFacts = (facts: ClaimFactsOfTick | null) => void;

/**
 * (agent-org#747) ONE OTHER DECLARED TRACKER'S CLAIMED ROWS, as the stall pass reads them. `key` is the tracker's declared key (`agent-org`), which every memory
 * entry and order subject of its rows is namespaced by, and `repo` is its `owner/repo`, which a pull request title's reference and the row's label history name.
 * `rows: null` is a tracker whose open rows could not be read, and `claimedComments: null` one whose claimed rows' comments could not: each is SAID as unread
 * and never read as "no claim" (a tracker read as empty would forget every nudge it had sent).
 */
export type TrackerClaims = { key: string; repo: string; rows: any[] | null; claimedComments: any[] | null };

/** A row's label history in ONE NAMED tracker: `io.labelEvents` is the home tracker's alone, and for another tracker's row number it would read the home row's. */
export type LabelEventsOf = (row: number, repo: string) => ReturnType<NonNullable<import("../claim-stall/stall-causes-and-claim-readings.ts").HostReads["labelEvents"]>>;

/** `evaluateClaims`'s inputs: the rows and their comments, the reads and seams, and the home tracker's facts. */
type EvaluateClaimsInputs = {
  rows: any[]; claimedComments: any[] | null; openPrs: any[]; mergedPrs: any[] | null; restartAt?: number | null;
  elsewhere?: import("../claim-stall/stall-causes-and-claim-readings.ts").ElsewherePrs; agents?: { label: string; status: string; }[] | null; agentSessions?: Map<string, string> | null;
  ledger?: () => string; io: import("../claim-stall/stall-causes-and-claim-readings.ts").HostReads; repo: string; now: number; stateDir: string;
  log: (line: string) => void; read: typeof readStallState; write: typeof writeStallState; onFacts?: OnClaimFacts; record?: typeof recordStalledNudges;
  trackers?: TrackerClaims[]; labelEventsOf?: LabelEventsOf; waitFacts?: WaitFacts | null;
};

/** What the home tracker's and every other tracker's claims are read with, beside their own rows and memory: the open pull requests and the merged ones, the repository and the tick, the declarations and the watching flags, and the ledger, restart, agents and held rows. */
type SharedReads = {
  openPrs: any[]; mergedPrs: any[] | null; elsewhere?: import("../claim-stall/stall-causes-and-claim-readings.ts").ElsewherePrs; repo: string; now: number; log: (line: string) => void;
  declarations: ReturnType<typeof readDeclarations>; watching: ReturnType<typeof canaryWatching>; ledger: () => string;
  restart: ReturnType<typeof restartFor>; agents: ReturnType<typeof agentsFor>; heldBy: ReturnType<typeof rowsPerSession>;
};

/** What one tracker's claims read gives: the readings, the rows whose facts could not be built with the reason, and the orders of the rows closed to `product-manager`. */
type ClaimsRead = ReturnType<typeof readClaims>;

/** A declared tracker with its claimed rows, or the reason its rows were not read. */
type TrackerUnit = { tracker: TrackerClaims; held: any[]; unread: string | null };

/** One declared tracker's read: the unit and what its claims read gave. */
type TrackerClaimsRead = { unit: TrackerUnit } & ClaimsRead;

/** What joins a tracker's key to a row number in a memory slot and an order subject: `agent-org#476`, the spelling `subjectRef` gives a pull request. */
const SCOPE_MARK = "#";

export const stallOrdersOrNone = (orders: import("../claims/claim-stall.ts").StallOrder[] | undefined) => orders ?? [];

/**
 * `claimStallTick` with its API-facing inputs read HERE, so `main` stays a list of reads: the merged-PR list is paid only when some row is
 * claimed (`GH_READS.conditionalOnClaimedBranches`). THE OPEN ROWS AND THE OPEN PULL REQUESTS ARE PASSED RAW, `null` for a refusal: with either
 * missing nothing is evaluated and nothing is written. A refused pull-request read coalesced to "none open" would read a holder whose PR is in
 * review as one with no PR at all (nudged, or, with a `blockedBy` edge, released), and a refused row read would empty the nudge memory.
 * @param rows the open rows, or `null` for a refused read
 * @param claimedComments the comments on the claimed rows, or `null` when they were not read
 * @param prs the open pull requests, or `null` for a refused read
 * @param options the seams the tick reads with, each defaulted
 * @param options.tick the tick to run, `claimStallTick` by default
 * @param options.merged reads the merged pull requests, paid only when some row is claimed
 * @param options.elsewhere reads the open pull requests of the other repositories
 * @param options.log where the tick's lines go
 * @param options.onFacts told the facts this tick built, `null` when none were evaluated
 * @param options.trackers the other declared trackers' claimed rows
 * @param options.waitFacts the facts a body `Waiting-for:` is read against
 * @param options.openRowsPaced true when pacing skipped the open rows, so their `null` is a skip and not a refusal
 */
export function claimStallsNow(rows: any[] | null, claimedComments: any[] | null, prs: any[] | null, { tick = claimStallTick, merged = readMergedPrs, elsewhere = readElsewherePrs,
  log = (line) => process.stderr.write(line), onFacts, trackers, waitFacts, openRowsPaced = false }: {
        tick?: typeof claimStallTick; merged?: typeof readMergedPrs; elsewhere?: typeof readElsewherePrs; log?: (line: string) => void;
        onFacts?: OnClaimFacts; trackers?: () => TrackerClaims[]; waitFacts?: WaitFacts | null;
        openRowsPaced?: boolean;
    } = {}) {
  const refused = noClaimReason({ rows, prs, openRowsPaced });
  if (refused !== null) {
    log(`claim-stall: ${refused}\n`);
    onFacts?.(null);
    return [];
  }
  if (rows === null || prs === null) return [];
  return claimedTick({ rows, claimedComments, prs, tick, merged, elsewhere, onFacts, trackers, waitFacts });
}

/** The tick over `ask`'s rows and pull requests: the merged and elsewhere reads are paid only when some row of either carries the claim label, and each seam is passed only where `ask`'s caller gave one. */
function claimedTick(ask: { rows: any[]; claimedComments: any[] | null; prs: any[]; tick: typeof claimStallTick; merged: typeof readMergedPrs;
  elsewhere: typeof readElsewherePrs; onFacts?: OnClaimFacts; trackers: (() => TrackerClaims[]) | undefined; waitFacts: WaitFacts | null | undefined; }) {
  const others = otherTrackerClaims(ask.trackers);
  const anyClaimed = anyRowClaimed(ask.rows, others);
  return ask.tick({ rows: ask.rows, claimedComments: ask.claimedComments, openPrs: ask.prs, mergedPrs: anyClaimed ? ask.merged() : null, ...(anyClaimed ? { elsewhere: ask.elsewhere() } : {}),
    ...(ask.onFacts === undefined ? {} : { onFacts: ask.onFacts }), ...(others.length === 0 ? {} : { trackers: others }), ...(ask.waitFacts === undefined ? {} : { waitFacts: ask.waitFacts }) });
}

/** Why this tick evaluated no claim, per `ask`: the pacing skipped the open rows -- agent-org#1401, their `null` a skip and not a refusal -- or a read was refused; null when every read answered. */
function noClaimReason(ask: { rows: any[] | null; prs: any[] | null; openRowsPaced: boolean }): string | null {
  if (ask.rows === null && ask.openRowsPaced && ask.prs !== null) return "the open rows were skipped by pacing this tick -- NO claim was evaluated.";
  if (ask.rows === null || ask.prs === null) return `the ${ask.rows === null ? "open rows" : "open pull requests"} could not be read -- NO claim was evaluated this tick.`;
  return null;
}

/** Every OTHER declared tracker's claimed rows, asked for by calling `trackers` here and not in `work-gate.ts`, so that what a tick reads is what it evaluates; empty when none are declared. A thrown read is a tracker said as unread (`rows: null`) by `claimStallTick`, and never an empty list. */
function otherTrackerClaims(trackers: (() => TrackerClaims[]) | undefined): TrackerClaims[] {
  return trackers === undefined ? [] : trackers();
}

/** Whether some row of `rows` or of `others` carries the claim label: the merged and elsewhere reads are paid only then. */
function anyRowClaimed(rows: any[], others: readonly TrackerClaims[]): boolean {
  return rows.some((r) => labelsOf(r).includes(CLAIM_LABEL)) || others.some((t) => (t.rows ?? []).some((r) => labelsOf(r).includes(CLAIM_LABEL)));
}

/**
 * THE WHOLE OF `claim-stalled` FOR ONE TICK: read every claimed row, decide, keep the nudge memory, and return the orders
 * (a nudge to a holder; a RELEASE that `wake.ts` performs).
 *
 * A READ THAT WAS REFUSED EVALUATES NOTHING. `claimedComments === null` means the row comments -- one of the four signals --
 * were not read, and a row read without them looks stalled when it may have been commented on a minute ago. `mergedPrs`
 * null is milder: only the merged release loses its evidence. A row this cannot READ is skipped by name on stderr, because
 * a silence about a claim would look like a claim that was fine.
 *
 * THE CLOCK NEVER STARTS BEFORE THE LAST `herdr.service` START (`restartAt`, 11f), and the tick reads it only when some row
 * is claimed at all. NEVER THROWS: a broken detector must not stop the orders behind it, and it says so.
 *
 * THE SECOND READING IS FAIR ONLY TO A HOLDER THAT WAS TOLD: for a row with a remembered nudge the tick reads the WAKE LEDGER for that nudge's
 * key, and the grace runs from the delivery it finds (`claimReading`). `ledger` is the seam for that read; an unreadable ledger reads as "not
 * delivered", which only DELAYS a release.
 *
 * `onFacts` (#3451) is how the facts this tick built reach `blockerClearedOrders`, which asks of the same holder "did you claim after the clearing, own a
 * pull request, move since" and would otherwise re-derive a narrower copy of these. A callback and not a second return value, because `decide` and every
 * caller of this function take ORDERS; it is called once per tick, with `null` when no claim was evaluated.
 *
 * `agents` (#2747) is herdr's own workspace listing, read the same way `restartAt` is: the caller's reading when given, else a live one --
 * and only when some row is claimed. `null` (herdr could not be asked) never releases a claim as "gone"; see `goneReading`'s own doc.
 * @param options the rows, comments, pull requests and seams the tick reads with, and the live reads they default to
 * @param options.io the host reads a claim's facts are built with
 * @param options.repo the home repository's checkout
 * @param options.now the tick's time, in milliseconds
 * @param options.stateDir the directory the stall memory is kept in
 * @param options.log where the tick's lines go
 * @param options.read reads the stall memory
 * @param options.write writes the stall memory
 * @param options.rows the open rows, or `null` for a refused read
 * @param options.claimedComments the comments on the claimed rows, `null` when unread
 * @param options.openPrs the open pull requests
 * @param options.mergedPrs the merged pull requests, `null` when unread
 * @param options.elsewhere the open pull requests of the other repositories
 * @param options.restartAt when herdr last restarted, `null` when unknown
 * @param options.agents herdr's workspace listing, `null` when it could not be read
 * @param options.agentSessions herdr's session ids, read for the restart notice
 * @param options.ledger the wake ledger's text
 * @param options.onFacts told the facts this tick built, `null` when none were evaluated
 * @param options.record writes the nudges that were sent
 * @param options.trackers the other declared trackers' claimed rows
 * @param options.labelEventsOf a row's label history in a named tracker
 * @param options.waitFacts the facts a body `Waiting-for:` is read against (absent or `null` reads no body wait, the gate's own rule for ready rows)
 */
export function claimStallTick({ io = LIVE_HOST_READS, repo = REPO_CHECKOUT, now = Date.now(),
  stateDir = REVIEWER_STATE_DIR, log = (line) => process.stderr.write(line), read = readStallState, write = writeStallState, ...inputs }: {
        rows: any[]; claimedComments: any[] | null; openPrs: any[]; mergedPrs: any[] | null;
        elsewhere?: import("../claim-stall/stall-causes-and-claim-readings.ts").ElsewherePrs; io?: import("../claim-stall/stall-causes-and-claim-readings.ts").HostReads; repo?: string; now?: number; restartAt?: number | null;
        agents?: { label: string; status: string; }[] | null; agentSessions?: Map<string, string> | null;
        stateDir?: string; log?: (line: string) => void; ledger?: () => string;
        read?: typeof readStallState; write?: typeof writeStallState; onFacts?: OnClaimFacts; record?: typeof recordStalledNudges;
        trackers?: TrackerClaims[]; labelEventsOf?: LabelEventsOf;
        waitFacts?: WaitFacts | null;
    }): import("../claims/claim-stall.ts").StallOrder[] {
  try {
    return evaluateClaims({ labelEventsOf: io === LIVE_HOST_READS ? readLabelEvents : undefined, ...inputs, io, repo, now, stateDir, log, read, write });
  } catch (err: any) {
    log(`claim-stall: could not run (${String(err?.message ?? err).split("\n")[0]}) -- no claim-stalled order this tick.\n`);
    inputs.onFacts?.(null);
    return [];
  }
}

/**
 * `claimStallTick`'s body, with every default resolved by its caller. NEVER CALLED WITHOUT THE CATCH ABOVE: a throw here is the tick's to report.
 *
 * EVERY DECLARED TRACKER'S CLAIMED ROWS (agent-org#747). The home tracker's rows are read exactly as they were; each of `trackers` is read with the same
 * readings, the same memory file and the same orders, its rows' memory entries and order subjects namespaced by the tracker's key (`agent-org#476`, so
 * `476` of the home tracker is another entry), and two things differ and are SAID where they happen: a tracker that cannot be read is skipped as UNREAD with
 * its memory kept (an empty claim list would forget its nudges), and a release of its rows carries the tracker's key (`ReleaseRequest.tracker`, agent-org#834),
 * which is how `wake.ts` reads the holder's `session:` label, comments and declines in THAT tracker's repository and not the home one's.
 * `onFacts` stays the home tracker's: `blockerClearedOrders` keys those facts by bare row number.
 * Another tracker's body waits are read against no facts, so they are unknown and excuse nothing.
 * A declarations directory that exists and cannot be read turns the declaration regime off for the tick, since absence is not proof.
 * @param inputs the tick's rows, reads and seams, and the home tracker's facts
 * @param inputs.rows the open rows
 * @param inputs.claimedComments the comments on the claimed rows, `null` when unread
 * @param inputs.openPrs the open pull requests
 * @param inputs.mergedPrs the merged pull requests, `null` when unread
 * @param inputs.elsewhere the open pull requests of the other repositories
 * @param inputs.restartAt when herdr last restarted, `null` when unknown
 * @param inputs.agents herdr's workspace listing, `null` when it could not be read
 * @param inputs.agentSessions herdr's session ids, read for the restart notice
 * @param inputs.ledger the wake ledger's text
 * @param inputs.io the host reads a claim's facts are built with
 * @param inputs.repo the home repository's checkout
 * @param inputs.now the tick's time, in milliseconds
 * @param inputs.stateDir the directory the stall memory is kept in
 * @param inputs.log where the tick's lines go
 * @param inputs.read reads the stall memory
 * @param inputs.write writes the stall memory
 * @param inputs.onFacts told the facts this tick built, `null` when none were evaluated
 * @param inputs.record writes the nudges that were sent
 * @param inputs.trackers the other declared trackers' claimed rows
 * @param inputs.labelEventsOf a row's label history in a named tracker
 * @param inputs.waitFacts the facts a body `Waiting-for:` is read against
 */
function evaluateClaims({ rows, claimedComments, openPrs, mergedPrs, elsewhere, restartAt, agents, agentSessions, ledger, io, repo, now, stateDir, log, read, write, onFacts, record = recordStalledNudges, trackers = [], labelEventsOf, waitFacts = null }: EvaluateClaimsInputs) {
  const held = rows.filter((r) => labelsOf(r).includes(CLAIM_LABEL));
  const homeUnread = noteHomeUnread({ held, claimedComments, log, onFacts });
  const units = trackerUnits(trackers, log);
  const readable = units.filter((unit) => unit.unread === null);
  if (homeUnread && readable.length === 0) return [];
  const everyHeld = [...(homeUnread ? [] : held), ...readable.flatMap((unit) => unit.held)];
  const statePath = `${stateDir}/${STALL_STATE_FILE}`;
  const before = read(statePath);
  const watching = canaryWatching(stateDir, now);
  const wakeLedger = ledger ?? (() => ledgerText(`${stateDir}/wake-ledger`));
  const declarations = everyHeld.length === 0 ? null : readDeclarations(`${stateDir}/${WORKER_STATE_DIR}`);
  logUnreadableDeclarations(declarations, log);
  const shared: SharedReads = { openPrs, mergedPrs, elsewhere, repo, now, log, declarations, watching, ledger: wakeLedger, restart: restartFor(everyHeld, restartAt),
    agents: agentsFor(everyHeld, agents), heldBy: rowsPerSession(everyHeld) };
  const homeBefore = unscoped(before);
  const home = homeClaimsRead({ homeUnread, shared, held, claimedComments, homeBefore, waitFacts, io, onFacts });
  const others = readable.map((unit) => {
    const { key, repo: trackerRepo } = unit.tracker;
    const read = readClaims({ ...shared, held: unit.held, byRow: commentsByRow(unit.tracker.claimedComments), key, trackerRepo, waitFacts: null,
      io: { ...io, labelEvents: labelEventsOf === undefined ? undefined : (row: number) => labelEventsOf(row, trackerRepo) } as typeof io,
      before: scopedView(before, `${key}#`) });
    if (unit.held.length > 0) log(`claim-stall: tracker \`${key}\` (${trackerRepo}): ${unit.held.length} claimed rows, ${read.readings.length} evaluated.\n`);
    return { unit, ...read };
  });
  const after = mergeStallState({ homeUnread, homeBefore, home, units, others, before, now });
  if (JSON.stringify(after) !== JSON.stringify(before)) write(statePath, after);
  const tail = sessionsAndOrders({ stateDir, everyHeld, agentSessions, agents, homeUnread, home, units, others, now, wakeLedger });
  if (tail.kept) writeAckedSessions(tail.sessionsPath, tail.ackedAfter, log);
  if (tail.kept) record({ readings: [...home.readings, ...others.flatMap((o) => o.readings)], now, logPath: `${stateDir}/${FAILURE_LEDGER_FILE}` });
  return tail.orders;
}

/** Whether the home tracker's claimed rows' comments could not be read, per `unread`'s rows and comments: said on stderr, with `unread`'s `onFacts` told as none, for a row read without them looks stalled when it may have been commented on a minute ago. */
function noteHomeUnread(unread: { held: any[]; claimedComments: any[] | null; log: (line: string) => void; onFacts?: OnClaimFacts }): boolean {
  const homeUnread = unread.held.length > 0 && unread.claimedComments === null;
  if (homeUnread) {
    unread.log("claim-stall: the comments on the claimed rows could not be read -- NO claim was evaluated this tick.\n");
    unread.onFacts?.(null);
  }
  return homeUnread;
}

/** Says, once per tick on `log`, the worker-state files `declarations` could not read (#460): those workers read as undeclared, absence not being proof. */
function logUnreadableDeclarations(declarations: ReturnType<typeof readDeclarations>, log: (line: string) => void): void {
  if (declarations !== null && declarations.unreadable.length > 0) log(`claim-stall: worker-state files that could not be read (those workers read as undeclared): ${declarations.unreadable.join(", ")}.\n`);
}

/** The home tracker's claims read, or the empty reading when `ask`'s comments could not be read; `ask`'s `onFacts` is told the moves of the tick when they were read. */
function homeClaimsRead(ask: { homeUnread: boolean; shared: SharedReads; held: any[]; claimedComments: any[] | null;
  homeBefore: import("../claim-stall/stall-causes-and-claim-readings.ts").StallState; waitFacts: WaitFacts | null;
  io: import("../claim-stall/stall-causes-and-claim-readings.ts").HostReads; onFacts?: OnClaimFacts }): ClaimsRead {
  if (ask.homeUnread) return { readings: [], skipped: new Map<number, string>(), closes: [] };
  const home = readClaims({ ...ask.shared, held: ask.held, byRow: commentsByRow(ask.claimedComments), key: "", trackerRepo: homeProjectDeclaration().tracker[0].repo, io: ask.io, before: ask.homeBefore, waitFacts: ask.waitFacts });
  ask.onFacts?.(movesOfTick(home));
  return home;
}

/** The stall state this tick writes: the home tracker's memory advanced by its readings -- or its own, when `state`'s comments could not be read -- each declared tracker's scoped slice likewise, and the scopes of trackers no longer declared carried over. */
function mergeStallState(state: { homeUnread: boolean; homeBefore: import("../claim-stall/stall-causes-and-claim-readings.ts").StallState; home: ClaimsRead;
  units: TrackerUnit[]; others: TrackerClaimsRead[]; before: import("../claim-stall/stall-causes-and-claim-readings.ts").StallState; now: number; }): import("../claim-stall/stall-causes-and-claim-readings.ts").StallState {
  const after = { ...(state.homeUnread ? state.homeBefore : nextStallState(state.homeBefore, state.home.readings, state.now)) };
  for (const unit of state.units) {
    const prefix = `${unit.tracker.key}#`;
    const mine = state.others.find((o) => o.unit === unit);
    Object.assign(after, scopedUnder(prefix, mine === undefined ? scopedView(state.before, prefix) : nextStallState(scopedView(state.before, prefix), mine.readings, state.now)));
  }
  Object.assign(after, unaskedSlots(state.before, after, state.units));
  return after;
}

/**
 * The orders and acked sessions `tail` stands for: the acked sessions read where the state directory is kept, the home tracker's told, each declared
 * tracker's told and ordered, and the scopes of trackers no longer declared carried over. #458: THE TWO THINGS THAT NEED THE STATE DIRECTORY ITSELF (the
 * restart memory and the failure ledger) are done by the caller only where one exists, so a tick run on a fixture with the `read`/`write` seams writes
 * nowhere; a failure of either is said and never stops the orders.
 */
function sessionsAndOrders(tail: { stateDir: string; everyHeld: any[]; agentSessions: Map<string, string> | null | undefined; agents: unknown; homeUnread: boolean; home: ClaimsRead; units: TrackerUnit[]; others: TrackerClaimsRead[]; now: number; wakeLedger: () => string; }): { orders: import("../claims/claim-stall.ts").StallOrder[]; ackedAfter: Record<string, string>; sessionsPath: string; kept: boolean } {
  const kept = existsSync(tail.stateDir); const sessionsPath = `${tail.stateDir}/${AGENT_SESSIONS_FILE}`;
  const sessions = agentSessionsFor(tail.everyHeld, tail.agentSessions, tail.agents);
  const acked = kept ? readAckedSessions(sessionsPath) : {};
  const homeTold = tail.homeUnread ? { orders: [], after: unscoped(acked) } : restartNotices({ readings: tail.home.readings, sessions, acked: unscoped(acked), delivered: (key) => nudgeDeliveredAt(tail.wakeLedger(), key) !== null });
  const ackedAfter: Record<string, string> = { ...homeTold.after };
  const told = trackerTold({ units: tail.units, others: tail.others, sessions, acked, now: tail.now, wakeLedger: tail.wakeLedger });
  const orders = [...(tail.homeUnread ? [] : claimStalledOrders(tail.home.readings, tail.now)), ...homeTold.orders, ...tail.home.closes, ...told.orders];
  Object.assign(ackedAfter, told.ackedAfter);
  Object.assign(ackedAfter, unaskedSlots(acked, ackedAfter, tail.units));
  return { orders, ackedAfter, sessionsPath, kept };
}

/** The memory entries of a scope this tick was not asked about -- a tracker no longer declared, or no tracker list at all -- which are nobody's to forget here: `source`'s slots `kept` lacks that no unit of `units` names. */
function unaskedSlots(source: Record<string, unknown>, kept: Record<string, unknown>, units: TrackerUnit[]): Record<string, unknown> {
  const unasked: Record<string, unknown> = {};
  for (const [slot, entry] of Object.entries(source)) {
    if (slot.includes(SCOPE_MARK) && !(slot in kept) && !units.some((unit) => slot.startsWith(`${unit.tracker.key}${SCOPE_MARK}`))) unasked[slot] = entry;
  }
  return unasked;
}

/** What each declared tracker in `told`'s rows was told and ordered this tick: the orders, namespaced by the tracker's key, and the acked-session entries they leave behind, scoped by the key. */
function trackerTold(told: { units: TrackerUnit[]; others: TrackerClaimsRead[]; sessions: Map<string, string> | null; acked: Record<string, string>; now: number; wakeLedger: () => string; }): { orders: import("../claims/claim-stall.ts").StallOrder[]; ackedAfter: Record<string, string> } {
  const orders: import("../claims/claim-stall.ts").StallOrder[] = []; const ackedAfter: Record<string, string> = {};
  for (const unit of told.units) {
    const { key, repo: trackerRepo } = unit.tracker; const prefix = `${key}#`;
    const mine = told.others.find((o) => o.unit === unit);
    if (mine === undefined) { Object.assign(ackedAfter, scopedUnder(prefix, scopedView(told.acked, prefix))); continue; }
    const notified = restartNotices({ readings: mine.readings, sessions: told.sessions, acked: scopedView(told.acked, prefix), delivered: (causeKey) => nudgeDeliveredAt(told.wakeLedger(), scopedCauseKey(key, causeKey)) !== null });
    Object.assign(ackedAfter, scopedUnder(prefix, notified.after));
    for (const order of [...claimStalledOrders(mine.readings, told.now), ...notified.orders, ...mine.closes]) orders.push(namespacedOrder(order, key, trackerRepo));
  }
  return { orders, ackedAfter };
}

/**
 * The wake ledger's text, `""` when it cannot be read.
 * @param path the wake ledger's file
 */
function ledgerText(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/**
 * A claim's delivery key as the ledger records it for another tracker's row: `<session>/claim-stalled/row-<n>/nudge-<at>` becomes `.../row-agent-org#<n>/...`,
 * so a nudge of `agent-org#476` and one of the home tracker's `476` are two entries in the ledger. The home tracker's keys are unchanged.
 * @param key the tracker's key, `""` for the home tracker
 * @param causeKey the delivery key of a claim's nudge, as the tick names it
 */
function scopedCauseKey(key: string, causeKey: string): string {
  return key === "" ? causeKey : causeKey.replace(/\/row-(\d+)\//, (_whole, row) => `/row-${subjectRef(key, Number(row))}/`);
}

/**
 * The readings of one tracker's held rows: each row's facts and its reading from the memory, the rows whose facts could not be built with the reason, and the verified closes.
 * @param options what one tracker's held rows are read with
 * @param options.held the rows that carry the claim label
 * @param options.byRow each claimed row's comments, by row number
 * @param options.openPrs the open pull requests
 * @param options.mergedPrs the merged pull requests, `null` when unread
 * @param options.elsewhere the open pull requests of the other repositories, when read
 * @param options.io the host reads a claim's facts are built with
 * @param options.repo the home repository's checkout
 * @param options.now the tick's time, in milliseconds
 * @param options.restart the herdr restart the no-progress clock may not precede, `null` when there is none
 * @param options.agents herdr's workspace listing, `null` when it could not be read
 * @param options.before the stall memory as the last tick left it
 * @param options.log where the tick's lines go
 * @param options.ledger the wake ledger's text
 * @param options.declarations what each worker's last turn declared, `null` when the directory cannot be read
 * @param options.key the tracker's declared key, `""` for the home tracker
 * @param options.trackerRepo the tracker's `owner/repo`
 * @param options.heldBy how many claimed rows each session holds across every tracker read
 * @param options.waitFacts the home repository's wait facts, `null` for another tracker, whose bare row numbers are not these
 * @param options.watching the machinery flags the canary is still watching, `null` when its file could not be read
 */
function readClaims({ held, byRow, openPrs, mergedPrs, elsewhere, io, repo, now, restart, agents, before, log, ledger, declarations, key, trackerRepo, heldBy, waitFacts, watching }: {
        held: any[]; byRow: Map<number, any[]>; openPrs: any[]; mergedPrs: any[] | null;
        elsewhere?: import("../claim-stall/stall-causes-and-claim-readings.ts").ElsewherePrs; io: import("../claim-stall/stall-causes-and-claim-readings.ts").HostReads; repo: string; now: number; restart: number | null;
        agents: { label: string; status: string; }[] | null;
        before: import("../claim-stall/stall-causes-and-claim-readings.ts").StallState; log: (line: string) => void; ledger: () => string; declarations: ReturnType<typeof readDeclarations>;
        key: string; trackerRepo: string; heldBy: Map<string, number>;
        waitFacts: WaitFacts | null;
        watching: ReadonlySet<string> | null;
    }): { readings: { facts: import("../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; reading: import("../claim-stall/stall-causes-and-claim-readings.ts").Reading; }[]; skipped: Map<number, string>; closes: import("../claims/claim-stall.ts").StallOrder[]; } {
  const readings: { facts: import("../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; reading: import("../claim-stall/stall-causes-and-claim-readings.ts").Reading; }[] = [];
  const skipped: Map<number, string> = new Map();
  const closes: import("../claims/claim-stall.ts").StallOrder[] = [];
  const where = key === "" ? "" : `[${key}] `;
  const mention = (row: number) => subjectMention({ repoKey: key, number: row });
  for (const row of held) {
    const sessions = labelsOf(row).filter((n: string) => n.startsWith(SESSION_PREFIX));
    if (sessions.length !== 1) {
      log(`claim-stall: ${where}${mention(row.number)} carries ${sessions.length} session labels -- not evaluated.\n`);
      continue;
    }
    const session = sessions[0].slice(SESSION_PREFIX.length);
    const built = claimFactsFrom({ row: row.number, title: row.title, session, waiting: declaredWait(row, session, waitFacts, watching),
      waitKind: declaredWaitOf(row, session, waitFacts, watching)?.kind ?? null, blockedBy: openBlockers(row), comments: byRow.get(Number(row.number)) ?? [], openPrs: withChecksPending(openPrs), mergedPrs,
      trackerRepo, sessionRows: heldBy.get(session), now,
      ...(elsewhere === undefined ? {} : { elsewhere: { ...elsewhere, open: elsewhere.open === null ? null : withChecksPending(elsewhere.open) } }), repo }, io);
    if ("skip" in built) {
      log(`claim-stall: ${where}${built.skip} -- not evaluated.\n`);
      skipped.set(Number(row.number), built.skip);
      continue;
    }
    const one = readOneClaim({ built, row, session, declarations, ledger, before, trackerRepo, now, agents, byRow, where, mention, restart, key, log });
    readings.push({ facts: one.facts, reading: one.reading });
    if (one.closed !== null) closes.push(verifiedCloseOrderOf(one.closed, { session, subject: mention(one.facts.row), now }));
  }
  return { readings, skipped, closes };
}

/**
 * The reading `one` stands for, of one held row: the declaration read against it, the claim's reading from the memory, the two readings said where they
 * are not the expected ones, and the verified close of the row when it has one. A clock that could not be dated from the label keeps the record's time, and the tick says so in a log line, which is not a reading.
 * A holder with work and a blocker is the expected hold, so it is not said every tick. A claim that names no branch is idle at its prompt by design, so it has no declaration to read.
 */
function readOneClaim(one: { built: import("../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; row: any; session: string; declarations: ReturnType<typeof readDeclarations>; ledger: () => string;
  before: import("../claim-stall/stall-causes-and-claim-readings.ts").StallState; trackerRepo: string; now: number; agents: { label: string; status: string; }[] | null; byRow: Map<number, any[]>; where: string; mention: (row: number) => string; restart: number | null; key: string; log: (line: string) => void; }):
  { facts: import("../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; reading: import("../claim-stall/stall-causes-and-claim-readings.ts").Reading; closed: VerifiedCloseOrder | null } {
  if (one.built.clockHeld !== undefined) one.log(`claim-stall: ${one.where}${one.mention(one.built.row)} (${one.session}) clock kept at the claim record: ${one.built.clockHeld}.\n`);
  const facts = one.declarations === null || one.built.nothing === true ? one.built : { ...one.built, declared: declarationReading(one.declarations.byClaimant.get(one.session), {
    row: one.built.row, claimedAt: one.built.claimedAt, turnStartedAt: lastDeliveredTo(one.ledger(), one.session), ownPrs: one.built.ownPrs ?? [], mergedPr: one.built.mergedPr, answersOwed: answersOwedBy(one.row).filter((owed) => owed !== one.session), repo: one.trackerRepo }) };
  const reading = readClaim(facts, { now: one.now, restartAt: one.restart, agents: one.agents, ...rememberedFor({ entry: one.before[facts.row], session: one.session, row: facts.row, ledger: one.ledger, key: one.key }) });
  if (reading.kind === "holding" && reading.expected !== true) one.log(`claim-stall: ${one.where}${one.mention(facts.row)} (${one.session}) is HELD, not released: ${reading.why}.\n`);
  if (reading.kind === "release" && reading.why === "gone") one.log(`claim-stall: ${one.where}${one.mention(facts.row)} (${one.session}) is GONE from herdr's own listing -- releasing.\n`);
  const verified = verifiedCloseOf({ row: facts.row, labels: labelsOf(one.row), session: one.session, facts, comments: one.byRow.get(Number(one.row.number)) ?? [], agents: one.agents, now: one.now });
  return { facts, reading, closed: verified };
}

/**
 * What the memory says about ONE claim's holder, as the reading's context: the nudge it was sent (with its delivery, read from the wake ledger),
 * the tick its session was first found gone, and the tick it was first found idle (#2999). A memory written for ANOTHER session is nobody's.
 * `key` is the row's tracker: the delivery is looked up under the key the order carried (`scopedCauseKey`), not under the home tracker's spelling of it.
 * @param options the memory of one claim's holder, and the row, session and tracker it is read for
 * @param options.entry the memory's entry for the row
 * @param options.session the claim's holder session
 * @param options.row the row's number
 * @param options.ledger the wake ledger's text
 * @param options.key the row's tracker key
 */
function rememberedFor({ entry, session, row, ledger, key }: { entry: import("../claim-stall/stall-causes-and-claim-readings.ts").StallState[string] | undefined; session: string; row: number; ledger: () => string; key: string; }) {
  const remembered = entry?.session === session ? entry : undefined;
  const nudge = remembered?.nudgedAt !== undefined ? { nudgedAt: remembered.nudgedAt, idle: remembered.idle === true,
    deliveredAt: nudgeDeliveredAt(ledger(), scopedCauseKey(key, nudgeKey(session, row, remembered.nudgedAt))),
    ...(remembered.nudges === undefined ? {} : { count: remembered.nudges }) } : null;
  return { nudge, goneSince: remembered?.goneSince ?? null, idleSince: remembered?.idleSince ?? null };
}

/**
 * (agent-org#1536) THE ORDER a {@link VerifiedCloseOrder} becomes: a prompt to `product-manager` (the reader that closes rows the claimant read as done), naming the
 * note and how long it has stood, so the close is checkable by whoever reads it. `discriminator` is the note, so a new note is a new order and the same one is not repeated.
 * @param close the verified close the row was ordered for
 * @param options the holder, the subject the order names, and the time
 * @param options.session the claim's holder session
 * @param options.subject the row's subject, as the prompt names it
 * @param options.now the tick's time, in milliseconds
 */
function verifiedCloseOrderOf(close: VerifiedCloseOrder, { session, subject, now }: { session: string; subject: string; now: number; }): import("../claims/claim-stall.ts").StallOrder {
  const minutes = Math.floor((now - close.verifiedAt) / 60_000);
  return { session: close.to, cause: "verified-close", subject, discriminator: close.note, causeKey: `verified-close:${close.row}`,
    prompt: `${subject} IS CLAIMED BY ${session}, WHICH WROTE "VERIFIED" (OR ITS DONE-WHEN ITEMS AS MET) ON IT ${minutes} MINUTES AGO AT ${close.note}, AND HAS BEEN IDLE SINCE. `
      + `THE ROW IS YOURS TO CLOSE: read each Done-when item against that note and the comments it names. If every item is met, close the row (\`gh issue close\`) with a comment that names `
      + "each item and the comment holding its reading. If one is not met, say which, and do not close it." };
}

/**
 * (agent-org#1536) THE GATE'S READING OF ONE CLAIMED ROW for the verified close: `verifiedCloseOrder`'s, fed the holder's idle run the way the claim-stall reading
 * has it -- `idleClaimantReading` on the same facts and herdr's listing. `idleSince` is the row's last move, as `org-health.ts` gives it, so an idle holder's run
 * is at least that long. A holder that is busy, waiting on a declared field, or whose listing could not be read is not idle, and its row is not ordered closed.
 * A commit or push git will not answer for cannot be dated, so the row is not ordered closed this tick.
 * @param options the row and its holder, with the facts and listing the idle reading is read from
 * @param options.row the row's number
 * @param options.labels the row's labels
 * @param options.session the claim's holder session
 * @param options.facts the claim's facts
 * @param options.comments the row's comments
 * @param options.agents herdr's workspace listing, `null` when it could not be read
 * @param options.now the tick's time, in milliseconds
 */
function verifiedCloseOf({ row, labels, session, facts, comments, agents, now }: { row: number; labels: string[]; session: string; facts: import("../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts;
  comments: any[]; agents: { label: string; status: string; }[] | null; now: number; }): VerifiedCloseOrder | null {
  let lastMove: number;
  try {
    lastMove = Math.max(facts.claimedAt, facts.comment ?? 0, facts.commit() ?? 0, facts.push() ?? 0);
  } catch (err) {
    if (err instanceof Unreadable) return null;
    throw err;
  }
  const idle = idleClaimantReading({ session, prs: withRedChecks(facts.ownPrs), built: facts.nothing !== true, waitKinds: facts.waitKind ? [facts.waitKind] : [] },
    { now, agents, idleSince: lastMove });
  if (idle.kind !== "watching" && idle.kind !== "stall") return null;
  return verifiedCloseOrder({ row, labels, claimant: session, claim: claimRecordOf(comments), comments, idleSince: idle.since }, { now });
}

/**
 * `declaredWait`'s decision with its KIND, which is the `WAIT_FIELDS` key `idle-claimant.ts` counts as a field (#2999): ONE decider for "this
 * row has a wait field", so the idle reading and the clock reading cannot disagree about a row. `blocked` (the label) is not a kind: it names
 * no referent. `fleet-hold` is a `Fleet-hold-until:` line, whose second meaning -- a claim on the workers -- nothing else reads.
 *
 * `canary-hour` is a row that names a machinery flag the canary is still watching (`canaryHourOf`), read after the row's own declared waits so a row that
 * states one keeps its kind.
 * @param row the claimed row
 * @param holder the claim's holder session
 * @param waitFacts the facts a body `Waiting-for:` is read against, `null` when none
 * @param watching the machinery flags the canary is still watching, `null` when its file could not be read
 */
function declaredWaitOf(row: any, holder: string, waitFacts: WaitFacts | null, watching: ReadonlySet<string> | null): { kind: string; phrase: string; } | null {
  if (labelsOf(row).includes(CHAIRMAN_LABEL)) return { kind: "chairman", phrase: `waiting on the chairman (${CHAIRMAN_LABEL})` };
  const waiting = waitingOn({ ...row, blockedBy: { nodes: [] } }) ?? fleetWaitingOn(row);
  if (waiting !== null && !(waiting.kind === "answer" && waiting.session === holder)) {
    const kind = waiting.kind === "date" ? "not-before" : waiting.kind === "row" ? "blocked-by" : waiting.kind;
    return { kind, phrase: describeWaiting(waiting) };
  }
  return canaryHourOf(row, watching) ?? waitingForOf(row, waitFacts);
}

/**
 * A `Waiting-for:` line in the row's body whose condition is NOT yet true (#1183). The body's own line is read here because `waitingOn` reads only
 * the fields above, so a holder that declared its wait in the body was nudged as though it had declared none. The line is read against the SAME facts
 * the work gate reads for ready rows (`waitFacts`), and a condition that is unknown (`null`: an unread reference, `manual`, an unreadable line) is NOT a
 * declared wait -- a failed read never excuses a quiet holder. A met condition returns `null` on the same tick, so the holder is nudged again.
 *
 * `kind` stays out of `WAIT_RELEASE_KINDS`: a holder with work is not released by it, and one with no work is kept `waiting`, as every unknown kind is.
 * @param row the claimed row
 * @param waitFacts the facts the body's line is read against, `null` when none
 */
function waitingForOf(row: any, waitFacts: WaitFacts | null): { kind: string; phrase: string; } | null {
  if (waitFacts === null) return null;
  const unmet = declaredWaitsOf(waitItemOf(row, "row")).waits.find((wait) => conditionHolds(wait, waitFacts) === false);
  return unmet === undefined ? null : { kind: "waiting-for", phrase: `Waiting-for: ${unmet.text}` };
}

/**
 * The `canary-hour` decision: a row whose title or body NAMES a flag the canary is still watching, read as `namesOwedKey` reads a name in
 * `flag-switch-ledger.ts` -- a whole word, not a prefix or a dotted part of a longer name.
 * @param row the claimed row
 * @param watching the machinery flags the canary is still watching, `null` when its file could not be read
 */
function canaryHourOf(row: any, watching: ReadonlySet<string> | null): { kind: string; phrase: string; } | null {
  if (watching === null) return null;
  const text = `${row.title}\n${row.body ?? ""}`;
  const flag = [...watching].find((name) => new RegExp(`(^|[^\\w.])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.])`).test(text));
  return flag === undefined ? null : { kind: "canary-hour", phrase: `waiting on the machinery canary for \`${flag}\`, which is still inside its hour` };
}

/**
 * What a row DECLARES it is waiting on, as a phrase, or `null`. Only the waits that are DATA the org already reads -- a
 * future `Not-before:`, an `answer:<session>` label, a `Fleet-hold-until:` and the chairman's label -- and NOT an open
 * `blockedBy` edge, which `claimReading` treats separately (a holder with nothing built is released from one).
 *
 * `answer:<the holder>` IS NOT A WAIT OF THE HOLDER'S. It says a session owes an answer, and when that session is the one holding the row it
 * is the row waiting on the HOLDER -- the opposite of a holder with a legitimate reason to be quiet. `ceo`'s ruling on the 2026-09-25 stalled
 * sweep (a comment on #2470, section B) has `product-manager` set `answer:<holder>` on each stalled claim to wake it; reading those as
 * declared waits would exempt exactly the rows this cause exists for. An `answer:` owed by ANOTHER session (`answer:product-manager` on a
 * row an orchestrator holds) is the holder waiting on a ruling, and is respected.
 * @param row the claimed row
 * @param holder the claim's holder session
 * @param waitFacts the facts a body `Waiting-for:` is read against, `null` when none
 * @param watching the machinery flags the canary is still watching, `null` when its file could not be read
 */
function declaredWait(row: any, holder: string, waitFacts: WaitFacts | null, watching: ReadonlySet<string> | null): string | null {
  return declaredWaitOf(row, holder, waitFacts, watching)?.phrase ?? null;
}

/**
 * How many claimed rows each session holds: a pull request's `session:` label names a session, which is a claim's own only for a session holding one (#3445).
 * @param held the claimed rows
 */
function rowsPerSession(held: any[]): Map<string, number> {
  const counts = new Map();
  for (const row of held) {
    for (const label of labelsOf(row).filter((n: string) => n.startsWith(SESSION_PREFIX))) {
      const session = label.slice(SESSION_PREFIX.length);
      counts.set(session, (counts.get(session) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * The herdr workspace listing `goneReading` needs (#2747): the caller's reading when it has one, else a live `herdr
 * workspace list` -- and only when some row is claimed, so a quiet org makes no herdr call either. Mirrors `restartFor`
 * exactly, for the same testability reason this file's own header states about "who is free": a live default is a seam,
 * never the only path, so the gate stays runnable from CI on a fixture alone.
 * @param held the claimed rows
 * @param given the caller's workspace listing, `null` for none, or `undefined` to read it live
 */
function agentsFor(held: any[], given: { label: string; status: string; }[] | null | undefined): { label: string; status: string; }[] | null {
  if (given !== undefined) return given;
  return held.length > 0 ? readAgents() : null;
}

/**
 * The restart the no-progress clock may not precede: the caller's reading when it has one, else `systemctl`'s -- and only when
 * some row is claimed, so a quiet org spawns nothing.
 * @param held the claimed rows
 * @param given the caller's restart time, `null` for none, or `undefined` to read it live
 */
function restartFor(held: any[], given: number | null | undefined): number | null {
  if (given !== undefined) return given;
  return held.length > 0 ? readHerdrRestart(systemctlRun) : null;
}

/**
 * What each holder's session was last told about, `{}` when the file is missing or unreadable: an unreadable memory only ever MISSES a notice, never repeats one.
 * @param path the restart memory's file
 */
function readAckedSessions(path: string): Record<string, string> {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeAckedSessions(path: string, acked: Record<string, string>, log: (line: string) => void) {
  const text = `${JSON.stringify(acked, null, 2)}\n`;
  const written = attempt(() => {
    if (text !== `${JSON.stringify(readAckedSessions(path), null, 2)}\n`) writeFileSync(path, text);
  });
  if (!written.ok) log(`claim-stall: the restart memory could not be written (${String((written.error as any)?.message ?? written.error).split("\n")[0]}) -- a restart notice may be offered again.\n`);
}

/**
 * The herdr agent listing's session ids the restart notice reads (#458): the caller's reading when it has one, else a live one -- unless the caller
 * supplied the workspace listing (`agents`) and not this, which is a fixture, and makes no herdr call. Only when some row is claimed.
 * @param held the claimed rows
 * @param given the caller's session ids, `null` for none, or `undefined` to read them live
 * @param agents the caller's workspace listing, if it gave one
 */
function agentSessionsFor(held: any[], given: Map<string, string> | null | undefined, agents: unknown): Map<string, string> | null {
  if (given !== undefined) return given;
  return held.length > 0 && agents === undefined ? readAgentSessions() : null;
}

/**
 * The claimed rows' comments by row number; `null` (unread) is an empty map here, and the caller has already said it was not read.
 * @param claimedComments the claimed rows with their comments, or `null` when unread
 */
function commentsByRow(claimedComments: any[] | null): Map<number, any[]> {
  return new Map((claimedComments ?? []).map((r) => [Number(r?.number), r?.comments ?? []]));
}

/**
 * An order of another tracker's row, with its subject and delivery key namespaced and its prompt saying which repository the number belongs to (a prompt
 * names a row as `#747`, which the holder's `gh` reads in the repository of its own checkout). A RELEASE carries the tracker's key (agent-org#834), so the
 * performer reads, comments on and declines the row in that tracker and not the home one's of the same number.
 * @param order the order the tick made for the row
 * @param key the tracker's key
 * @param repo the tracker's `owner/repo`
 */
function namespacedOrder(order: import("../claims/claim-stall.ts").StallOrder, key: string, repo: string): import("../claims/claim-stall.ts").StallOrder {
  const row = /^row-(\d+)$/.exec(order.subject)?.[1];
  if (row === undefined) return order;
  const ref = subjectRef(key, Number(row));
  return { ...order, subject: `row-${ref}`, causeKey: scopedCauseKey(key, order.causeKey),
    ...(order.release === undefined ? {} : { release: { ...order.release, tracker: key } }),
    prompt: `${order.prompt}\n\nTHIS ROW IS \`${ref}\` OF \`${repo}\`, NOT THE PRIMARY'S #${row}: put \`--repo ${repo}\` on every \`gh\` command that names it, and read its number as \`${ref}\`.` };
}

/** `scopedView`'s inverse: `view`'s entries, each under `prefix`. PURE. */
function scopedUnder<T>(prefix: string, view: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(view).map(([slot, entry]) => [`${prefix}${slot}`, entry]));
}

/**
 * One tracker's entries of a memory (those under `prefix`, `agent-org#`), with the prefix taken off, so the readers that key by row see their own rows.
 * @param memory the whole memory, every tracker's entries
 * @param prefix the tracker's prefix, such as `agent-org#`
 */
function scopedView<T>(memory: Record<string, T>, prefix: string): Record<string, T> {
  return Object.fromEntries(Object.entries(memory).filter(([slot]) => slot.startsWith(prefix)).map(([slot, entry]) => [slot.slice(prefix.length), entry]));
}

/**
 * The home tracker's entries of a memory: a bare row number, with no tracker key before it.
 * @param memory the whole memory, every tracker's entries
 */
function unscoped<T>(memory: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(memory).filter(([slot]) => !slot.includes(SCOPE_MARK)));
}

/**
 * The machinery flags the canary is still WATCHING at `now`: switched ON, with no final verdict (`passed` or `reverted`), and inside the hour its `onAt`
 * starts (a flag the gate has not yet started has no `onAt`, and its hour has not begun, so it is watching). Read from the canary file in `stateDir`, the
 * file the gate writes. The names are the file's own keys: `switchFlag` writes only a name in `FLAG_REGISTRY`, so these are the registered flags, and
 * the registry is not imported here because `machinery-flag.ts` imports this family's work-gate modules, and importing it from here throws at load (a TDZ error).
 * `null` when that file cannot be read or is not its shape: a failed read never excuses a quiet holder.
 */
function canaryWatching(stateDir: string, now: number): ReadonlySet<string> | null {
  const path = `${stateDir}/${CANARY_STATE_FILE}`;
  let state: CanaryState;
  try {
    state = parseCanaryState(existsSync(path) ? readFileSync(path, "utf8") : null);
  } catch {
    return null;
  }
  const windowMs = DEFAULT_CANARY_OPTIONS.windowMinutes * 60_000;
  return new Set(Object.keys(state.flags).filter((name) => {
    const record = state.flags[name];
    return machineryFlagOn(state, name) && record.verdict !== "passed" && record.verdict !== "reverted" && (record.onAt === null || now < record.onAt + windowMs);
  }));
}

/**
 * The home tracker's moves for `onFacts`, the ONE reader that asks every row for its commit and push (its consumers, `org-health` and
 * `blockerClearedOrders`, hold them as plain numbers). A row whose git would not answer is left out of `moves` and named in `skipped`, as it was when the
 * build itself read git: its reading is `holding` (agent-org#1083), and a missing move is "not read", never "no commit".
 * @param home the home tracker's readings and the rows it skipped
 * @param home.readings the list of object with `facts`
 * @param home.skipped A row whose git would not answer is left out of `moves` and named in `skipped`, as it was when the build itself read git: its reading is `holding` (agent-org#1083), and a missing move is "not read", never "no commit".
 */
function movesOfTick(home: { readings: { facts: import("../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; }[]; skipped: Map<number, string>; }): ClaimFactsOfTick {
  const moves = new Map<number, ClaimMoves>();
  const skipped = new Map(home.skipped);
  home.readings.forEach(({ facts }) => {
    try {
      moves.set(facts.row, movesOf(facts));
    } catch (err) {
      if (!(err instanceof Unreadable)) throw err;
      skipped.set(facts.row, `#${facts.row}: ${err.message}`);
    }
  });
  return { moves, skipped };
}

/**
 * The fields `idleClaimantReading` reads a holder's wait from (a review, a check, an approval, a hold) are already on `ownPrs`, so this makes no new read.
 * @param facts the claim's facts
 */
function movesOf(facts: import("../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts): ClaimMoves {
  return { claimedAt: facts.claimedAt, comment: facts.comment, commit: facts.commit(), push: facts.push(),
    openPrs: (facts.ownPrs ?? []).map((pr: any) => ({ createdAt: pr.createdAt, labels: pr.labels, number: pr.number, repoKey: pr.repoKey,
      reviewDecision: pr.reviewDecision, checksPending: pr.checksPending })),
    mergedAt: facts.mergedPr?.mergedAt ?? null };
}

/**
 * Each tracker with its claimed rows, or the reason its rows were not read; an unread tracker is said here, once per tick.
 * @param trackers the declared trackers, each with its rows
 * @param log where the unread trackers are said
 */
function trackerUnits(trackers: TrackerClaims[], log: (line: string) => void) {
  return trackers.map((tracker) => {
    const heldRows = tracker.rows === null ? [] : tracker.rows.filter((r) => labelsOf(r).includes(CLAIM_LABEL));
    const unread = tracker.rows === null ? "its open rows could not be read"
      : heldRows.length > 0 && tracker.claimedComments === null ? "the comments on its claimed rows could not be read" : null;
    if (unread !== null) log(`claim-stall: tracker \`${tracker.key}\` (${tracker.repo}): ${unread} -- its claimed rows were NOT evaluated this tick (UNREAD, which is not "no claim"; its nudge memory is kept).\n`);
    return { tracker, held: heldRows, unread };
  });
}

/**
 * #3535: A CLOSED ROW'S CLAIM, as orders -- the release, and for a `worker-<n>` caught mid-turn the interrupt that rides it. The read was made by the gate's
 * follow-ups wave (`closedClaimsWhenWorkerListed`), with herdr's listing it was decided from, so this makes NO call: `null` is "not asked" (herdr listed no
 * per-row instance) and yields nothing, and `{ rows: null }` is said as unread by `closedClaimOrders`, never read as "no closed claim".
 * The per-row instance is `worker-<n>`, the roster's own family (`familyNumber`): a standing seat is released and never interrupted by this cause. The own-pull-request line is said once per stand, in its own file beside the stall memory: without a `stateDir` there is no memory, so it is said each time asked. An entry this tick did not say is dropped, so a stand that ends is said again if it comes back.
 * @param closed the closed rows the tick read, with the herdr listing they were read with, `null` when not asked
 * @param options the reads and the names the orders are made with, each defaulted
 * @param options.repo the home repository's checkout
 * @param options.isInstance whether a session is a per-row instance
 * @param options.log where the lines go
 * @param options.trackerRepo the tracker's `owner/repo`
 * @param options.stateDir the directory the lines memory is kept in, when there is one
 * @param options.read reads the lines memory
 * @param options.write writes the lines memory
 */
export function closedClaimsNow(closed: { rows: import("../claims/claim-stall.ts").ClosedClaimedRow[] | null; agents: { label: string; status: string; }[] | null; } | null, { repo = REPO_CHECKOUT, isInstance = (session) => familyNumber(session) !== null,
  log = (line) => process.stderr.write(line), trackerRepo, stateDir, read = (path) => readJsonObject(path), write = (path, lines) => writeJsonObject(path, lines) }: { repo?: string; isInstance?: (session: string) => boolean; log?: (line: string) => void; trackerRepo?: string;
  stateDir?: string; read?: (path: string) => ClosedLines; write?: (path: string, lines: ClosedLines) => void; } = {}): import("../claims/claim-stall.ts").StallOrder[] {
  if (closed === null) return [];
  if (stateDir === undefined || closed.rows === null) return closedClaimOrders({ ...closed, repo, isInstance, log, trackerRepo }).orders;
  const path = `${stateDir}/${CLOSED_CLAIM_LINES_FILE}`;
  const before = read(path);
  const { orders, stands } = closedClaimOrders({ ...closed, repo, isInstance, log, trackerRepo, said: before });
  const prefix = `${trackerRepo ?? ""}#`;
  const kept = Object.fromEntries(Object.entries(before).filter(([key]) => !key.startsWith(prefix)));
  const after = { ...kept, ...stands };
  if (JSON.stringify(after) !== JSON.stringify(before)) write(path, after);
  return orders;
}

/** #1463: the own-pull-request lines the last tick said, one stand per row (`closedClaimsNow`). */
export const CLOSED_CLAIM_LINES_FILE = "closed-claim-lines.json";
/** #1463: `tracker#row` -> the stand (`session#pull request`) its line was said for. */
type ClosedLines = Record<string, string>;
