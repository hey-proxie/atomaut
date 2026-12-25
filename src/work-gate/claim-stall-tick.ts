/**
 * This file imports from `work-gate.ts`, a cycle that is safe while nothing here reads an imported binding at load time.
 * `work-gate.ts` re-exports every name this file exports that it exported before.
 * `withChecksPending` stayed in `work-gate.ts`: it reads the PR rollup, and `org-health.test.ts` enlists any file that does.
 */
import { labelsOf, REVIEWER_STATE_DIR } from "./vocabulary.ts";
import { REPO_CHECKOUT, readMergedPrs, readElsewherePrs } from "./reads.ts";
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { gitRun, STALL_STATE_FILE, readLabelEvents } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { doesPathExist, statMtime, readStallState, writeStallState, nextStallState, claimStalledOrders, nudgeDeliveredAt, restartNotices, recordStalledNudges, AGENT_SESSIONS_FILE } from "../claims/claim-stall.ts";
import { FAILURE_LEDGER_FILE } from "../failures/failure-ledger.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import type { WaitFacts } from "../holds/wait-condition.types.ts";
import { WORKER_STATE_DIR, readDeclarations } from "../agents/worker-state.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { existsSync, readFileSync } from "node:fs";
import { canaryWatching } from "./claim-stall-tick/declared-waits.ts";
import { agentsFor, restartFor, readAckedSessions, writeAckedSessions, agentSessionsFor } from "./claim-stall-tick/herdr-reads-and-restart-memory.ts";
import { unaskedSlots, scopedCauseKey, namespacedOrder, scopedUnder, scopedView, unscoped, trackerUnits } from "./claim-stall-tick/tracker-scopes.ts";
import type { TrackerClaims, TrackerUnit } from "./claim-stall-tick/tracker-scopes.types.ts";
import { readClaims, commentsByRow, movesOfTick } from "./claim-stall-tick/claim-row-readings.ts";
import type { ClaimMoves, ClaimFactsOfTick } from "./claim-stall-tick/claim-row-readings.types.ts";

/**
 * What the live tick reads the host with. `labelEvents` (#4789) is the tracker's row history, so a merge counts only from when THIS session's label
 * was added; without it a hand-started engineer inherits the previous holder's merged pull request. #612 reads the same history for the stall clock,
 * so without it a hand-started engineer is nudged at its first tick.
 */
export const LIVE_HOST_READS: import("../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts").HostReads = { git: gitRun, exists: doesPathExist, mtime: statMtime,
  labelEvents: (row: number) => readLabelEvents(row, homeProjectDeclaration().tracker[0].repo) };

/** `null` is a tick that evaluated NO claim (a refused read), never "no claims" */
export type OnClaimFacts = (facts: ClaimFactsOfTick | null) => void;

/** A row's label history in ONE NAMED tracker: `io.labelEvents` is the home tracker's alone, and for another tracker's row number it would read the home row's. */
export type LabelEventsOf = (row: number, repo: string) => ReturnType<NonNullable<import("../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts").HostReads["labelEvents"]>>;

/** `evaluateClaims`'s inputs: the rows and their comments, the reads and seams, and the home tracker's facts. */
type EvaluateClaimsInputs = {
  rows: any[]; claimedComments: any[] | null; openPrs: any[]; mergedPrs: any[] | null; restartAt?: number | null;
  elsewhere?: import("../claim-stall/stall-causes-and-claim-readings.ts").ElsewherePrs; agents?: { label: string; status: string; }[] | null; agentSessions?: Map<string, string> | null;
  ledger?: () => string; io: import("../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts").HostReads; repo: string; now: number; stateDir: string;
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

/** One declared tracker's read: the unit and what its claims read gave. */
type TrackerClaimsRead = { unit: TrackerUnit } & ClaimsRead;

export const stallOrdersOrNone = (orders: import("../claims/claim-stall.types.ts").StallOrder[] | undefined) => orders ?? [];

/**
 * `claimStallTick` with its API-facing inputs read HERE, so `main` stays a list of reads: the merged-PR list is paid only when some row is
 * claimed (`GH_READS.conditionalOnClaimedBranches`). THE OPEN ROWS AND THE OPEN PULL REQUESTS ARE PASSED RAW, `null` for a refusal: with either
 * missing nothing is evaluated and nothing is written. A refused pull-request read coalesced to "none open" would read a holder whose PR is in
 * review as one with no PR at all (nudged, or, with a `blockedBy` edge, released), and a refused row read would empty the nudge memory.
 * @param rows the open rows, or `null` for a refused read
 * @param claimedComments the comments on the claimed rows, or `null` when they were not read
 * @param options the open pull requests, and the seams the tick reads with, each defaulted
 * @param options.prs the open pull requests, or `null` for a refused read
 * @param options.tick the tick to run, `claimStallTick` by default
 * @param options.merged reads the merged pull requests, paid only when some row is claimed
 * @param options.elsewhere reads the open pull requests of the other repositories
 * @param options.log where the tick's lines go
 * @param options.onFacts told the facts this tick built, `null` when none were evaluated
 * @param options.trackers the other declared trackers' claimed rows
 * @param options.waitFacts the facts a body `Waiting-for:` is read against
 * @param options.openRowsPaced true when pacing skipped the open rows, so their `null` is a skip and not a refusal
 */
export function claimStallsNow(rows: any[] | null, claimedComments: any[] | null, { prs, tick = claimStallTick, merged = readMergedPrs, elsewhere = readElsewherePrs,
  log = (line) => process.stderr.write(line), onFacts, trackers, waitFacts, openRowsPaced = false }: {
        prs: any[] | null; tick?: typeof claimStallTick; merged?: typeof readMergedPrs; elsewhere?: typeof readElsewherePrs; log?: (line: string) => void;
        onFacts?: OnClaimFacts; trackers?: () => TrackerClaims[]; waitFacts?: WaitFacts | null;
        openRowsPaced?: boolean;
    }) {
  const refused = noClaimReason({ rows, prs, openRowsPaced });
  if (refused !== null) return noClaimsSaid(refused, { log, onFacts });
  if (rows === null || prs === null) return [];
  return claimedTick({ rows, claimedComments, prs, tick, merged, elsewhere, onFacts, trackers, waitFacts });
}

function noClaimsSaid(refused: string, { log, onFacts }: Readonly<{ log: (line: string) => void; onFacts?: OnClaimFacts }>): never[] {
  log(`claim-stall: ${refused}\n`);
  onFacts?.(null);
  return [];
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

type ClaimStallTickInputs = {
        rows: any[]; claimedComments: any[] | null; openPrs: any[]; mergedPrs: any[] | null;
        elsewhere?: import("../claim-stall/stall-causes-and-claim-readings.ts").ElsewherePrs; io?: import("../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts").HostReads; repo?: string; now?: number; restartAt?: number | null;
        agents?: { label: string; status: string; }[] | null; agentSessions?: Map<string, string> | null;
        stateDir?: string; log?: (line: string) => void; ledger?: () => string;
        read?: typeof readStallState; write?: typeof writeStallState; onFacts?: OnClaimFacts; record?: typeof recordStalledNudges;
        trackers?: TrackerClaims[]; labelEventsOf?: LabelEventsOf;
        waitFacts?: WaitFacts | null;
    };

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
  stateDir = REVIEWER_STATE_DIR, log = (line) => process.stderr.write(line), read = readStallState, write = writeStallState, ...inputs }: ClaimStallTickInputs): import("../claims/claim-stall.types.ts").StallOrder[] {
  return evaluateOrReport(() => evaluateClaims({ labelEventsOf: io === LIVE_HOST_READS ? readLabelEvents : undefined, ...inputs, io, repo, now, stateDir, log, read, write }),
    { log, onFacts: inputs.onFacts });
}

function evaluateOrReport(evaluate: () => import("../claims/claim-stall.types.ts").StallOrder[], report: Readonly<{ log: (line: string) => void; onFacts?: OnClaimFacts }>): import("../claims/claim-stall.types.ts").StallOrder[] {
  try {
    return evaluate();
  } catch (err: any) {
    return couldNotRun(String(err?.message ?? err).split("\n")[0], report);
  }
}

function couldNotRun(reason: string, { log, onFacts }: Readonly<{ log: (line: string) => void; onFacts?: OnClaimFacts }>): never[] {
  log(`claim-stall: could not run (${reason}) -- no claim-stalled order this tick.\n`);
  onFacts?.(null);
  return [];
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
function evaluateClaims(inputs: EvaluateClaimsInputs) {
  const tick = heldOfTick(inputs);
  if (tick.homeUnread && tick.readable.length === 0) return [];
  const reads = readsOfTick(inputs, tick);
  const after = mergeStallState({ homeUnread: tick.homeUnread, homeBefore: reads.homeBefore, home: reads.home, units: tick.units, others: reads.others, before: reads.before, now: inputs.now });
  if (JSON.stringify(after) !== JSON.stringify(reads.before)) inputs.write(reads.statePath, after);
  return settleTick(inputs, { ...tick, ...reads });
}

function heldOfTick({ rows, claimedComments, trackers = [], log, onFacts }: EvaluateClaimsInputs) {
  const held = rows.filter((r) => labelsOf(r).includes(CLAIM_LABEL));
  const homeUnread = noteHomeUnread({ held, claimedComments, log, onFacts });
  const units = trackerUnits(trackers, log);
  const readable = units.filter((unit) => unit.unread === null);
  const everyHeld = [...(homeUnread ? [] : held), ...readable.flatMap((unit) => unit.held)];
  return { held, homeUnread, units, readable, everyHeld };
}

function readsOfTick(inputs: EvaluateClaimsInputs, tick: ReturnType<typeof heldOfTick>) {
  const statePath = `${inputs.stateDir}/${STALL_STATE_FILE}`;
  const before = inputs.read(statePath);
  const watching = canaryWatching(inputs.stateDir, inputs.now);
  const wakeLedger = inputs.ledger ?? (() => ledgerText(`${inputs.stateDir}/wake-ledger`));
  const declarations = tick.everyHeld.length === 0 ? null : readDeclarations(`${inputs.stateDir}/${WORKER_STATE_DIR}`);
  const shared = sharedReadsOf(inputs, { everyHeld: tick.everyHeld, watching, ledger: wakeLedger, declarations });
  const homeBefore = unscoped(before);
  const home = homeClaimsRead({ homeUnread: tick.homeUnread, shared, held: tick.held, claimedComments: inputs.claimedComments, homeBefore, waitFacts: inputs.waitFacts ?? null, io: inputs.io, onFacts: inputs.onFacts });
  const others = othersReadOf(inputs, { readable: tick.readable, shared, before });
  return { statePath, before, homeBefore, home, others, wakeLedger };
}

function sharedReadsOf(inputs: EvaluateClaimsInputs, tick: { everyHeld: any[]; watching: SharedReads["watching"]; ledger: SharedReads["ledger"]; declarations: SharedReads["declarations"]; }): SharedReads {
  logUnreadableDeclarations(tick.declarations, inputs.log);
  return { openPrs: inputs.openPrs, mergedPrs: inputs.mergedPrs, elsewhere: inputs.elsewhere, repo: inputs.repo, now: inputs.now, log: inputs.log, declarations: tick.declarations, watching: tick.watching, ledger: tick.ledger,
    restart: restartFor(tick.everyHeld, inputs.restartAt), agents: agentsFor(tick.everyHeld, inputs.agents), heldBy: rowsPerSession(tick.everyHeld) };
}

function othersReadOf({ labelEventsOf, io, log }: EvaluateClaimsInputs, { readable, shared, before }: { readable: TrackerUnit[]; shared: SharedReads; before: ReturnType<typeof readStallState>; }) {
  return readable.map((unit) => {
    const { key, repo: trackerRepo } = unit.tracker;
    const read = readClaims({ ...shared, held: unit.held, byRow: commentsByRow(unit.tracker.claimedComments), key, trackerRepo, waitFacts: null,
      io: { ...io, labelEvents: labelEventsOf === undefined ? undefined : (row: number) => labelEventsOf(row, trackerRepo) } as typeof io,
      before: scopedView(before, `${key}#`) });
    if (unit.held.length > 0) log(`claim-stall: tracker \`${key}\` (${trackerRepo}): ${unit.held.length} claimed rows, ${read.readings.length} evaluated.\n`);
    return { unit, ...read };
  });
}

function settleTick(inputs: EvaluateClaimsInputs, tick: ReturnType<typeof heldOfTick> & ReturnType<typeof readsOfTick>) {
  const tail = sessionsAndOrders({ stateDir: inputs.stateDir, everyHeld: tick.everyHeld, agentSessions: inputs.agentSessions, agents: inputs.agents, homeUnread: tick.homeUnread, home: tick.home, units: tick.units, others: tick.others, now: inputs.now, wakeLedger: tick.wakeLedger });
  if (tail.kept) writeAckedSessions(tail.sessionsPath, tail.ackedAfter, inputs.log);
  if (tail.kept) (inputs.record ?? recordStalledNudges)({ readings: [...tick.home.readings, ...tick.others.flatMap((o) => o.readings)], now: inputs.now, logPath: `${inputs.stateDir}/${FAILURE_LEDGER_FILE}` });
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
  io: import("../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts").HostReads; onFacts?: OnClaimFacts }): ClaimsRead {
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
    Object.assign(after, unitStateAfter({ before: state.before, others: state.others, now: state.now, unit }));
  }
  Object.assign(after, unaskedSlots(state.before, after, state.units));
  return after;
}

function unitStateAfter({ before, others, now, unit }: Readonly<{ before: import("../claim-stall/stall-causes-and-claim-readings.ts").StallState; others: TrackerClaimsRead[]; now: number; unit: TrackerUnit }>) {
  const prefix = `${unit.tracker.key}#`;
  const mine = others.find((o) => o.unit === unit);
  return scopedUnder(prefix, mine === undefined ? scopedView(before, prefix) : nextStallState(scopedView(before, prefix), mine.readings, now));
}

/**
 * The orders and acked sessions `tail` stands for: the acked sessions read where the state directory is kept, the home tracker's told, each declared
 * tracker's told and ordered, and the scopes of trackers no longer declared carried over. #458: THE TWO THINGS THAT NEED THE STATE DIRECTORY ITSELF (the
 * restart memory and the failure ledger) are done by the caller only where one exists, so a tick run on a fixture with the `read`/`write` seams writes
 * nowhere; a failure of either is said and never stops the orders.
 */
function sessionsAndOrders(tail: { stateDir: string; everyHeld: any[]; agentSessions: Map<string, string> | null | undefined; agents: unknown; homeUnread: boolean; home: ClaimsRead; units: TrackerUnit[]; others: TrackerClaimsRead[]; now: number; wakeLedger: () => string; }): { orders: import("../claims/claim-stall.types.ts").StallOrder[]; ackedAfter: Record<string, string>; sessionsPath: string; kept: boolean } {
  const kept = existsSync(tail.stateDir);
  const sessions = agentSessionsFor(tail.everyHeld, tail.agentSessions, tail.agents);
  const acked = kept ? readAckedSessions(`${tail.stateDir}/${AGENT_SESSIONS_FILE}`) : {};
  const homeTold = tail.homeUnread ? { orders: [], after: unscoped(acked) } : restartNotices({ readings: tail.home.readings, sessions, acked: unscoped(acked), delivered: (key) => nudgeDeliveredAt(tail.wakeLedger(), key) !== null });
  const ackedAfter: Record<string, string> = { ...homeTold.after };
  const told = trackerTold({ units: tail.units, others: tail.others, sessions, acked, now: tail.now, wakeLedger: tail.wakeLedger });
  const orders = [...(tail.homeUnread ? [] : claimStalledOrders(tail.home.readings, tail.now)), ...homeTold.orders, ...tail.home.closes, ...told.orders];
  Object.assign(ackedAfter, told.ackedAfter);
  Object.assign(ackedAfter, unaskedSlots(acked, ackedAfter, tail.units));
  return { orders, ackedAfter, sessionsPath: `${tail.stateDir}/${AGENT_SESSIONS_FILE}`, kept };
}

/** What each declared tracker in `told`'s rows was told and ordered this tick: the orders, namespaced by the tracker's key, and the acked-session entries they leave behind, scoped by the key. */
function trackerTold(told: { units: TrackerUnit[]; others: TrackerClaimsRead[]; sessions: Map<string, string> | null; acked: Record<string, string>; now: number; wakeLedger: () => string; }): { orders: import("../claims/claim-stall.types.ts").StallOrder[]; ackedAfter: Record<string, string> } {
  const orders: import("../claims/claim-stall.types.ts").StallOrder[] = [];
  const ackedAfter: Record<string, string> = {};
  for (const unit of told.units) {
    tellUnit({ told, unit, orders, ackedAfter });
  }
  return { orders, ackedAfter };
}

type ToldUnit = Readonly<{ told: Parameters<typeof trackerTold>[0]; unit: TrackerUnit; orders: import("../claims/claim-stall.types.ts").StallOrder[]; ackedAfter: Record<string, string> }>;

function tellUnit({ told, unit, orders, ackedAfter }: ToldUnit): void {
  const { key, repo: trackerRepo } = unit.tracker;
  const prefix = `${key}#`;
  const mine = told.others.find((o) => o.unit === unit);
  if (mine === undefined) {
    Object.assign(ackedAfter, scopedUnder(prefix, scopedView(told.acked, prefix)));
    return;
  }
  const notified = restartNotices({ readings: mine.readings, sessions: told.sessions, acked: scopedView(told.acked, prefix), delivered: (causeKey) => nudgeDeliveredAt(told.wakeLedger(), scopedCauseKey(key, causeKey)) !== null });
  Object.assign(ackedAfter, scopedUnder(prefix, notified.after));
  for (const order of [...claimStalledOrders(mine.readings, told.now), ...notified.orders, ...mine.closes]) orders.push(namespacedOrder(order, key, trackerRepo));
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

export { closedClaimsNow, CLOSED_CLAIM_LINES_FILE } from "./claim-stall-tick/closed-claim-lines.ts";

// The moved type stays importable from here: src/packaging/outcome-clock.test.ts is held and cannot change its import.
export type { ClaimMoves } from "./claim-stall-tick/claim-row-readings.types.ts";


