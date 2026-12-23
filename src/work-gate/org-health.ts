/**
 * The imports of the work-gate family close a cycle with its entry point, so nothing here may read an imported binding at load time (`MAX_WAIT_READS` is a literal).
 * The import of `redPrFacts` stays with its one caller, which the guard in `org-health.test.ts` checks, and `work-gate.ts` re-exports every name this file exports.
 */
import { REPO_CHECKOUT, webhookMode } from "./reads.ts";
import { HOUR_MS, MAX_ROW_ORDERS_PER_TICK, scopesOf, labelsOf, sessionOf, REVIEWER_STATE_DIR } from "./vocabulary.ts";
import { fleetBatchRows } from "./causes/rows-fleet-batch.ts";
import { defaultRun, repoNow, forgetReads, readWithFirstWaveTogether } from "./reads/read-memo-and-exit.ts";
import { shouldBeMerging } from "./causes/pr-checks.ts";
import { dispatchedLabJobsOrSay } from "./tick/tick-decisions-and-flags.ts";
import { redPrFacts } from "./tick.ts";
import { partitionUnclaimed } from "./causes/rows-claims.ts";
import { openBlockers } from "./causes/rows-amended.ts";
import { rowKind, productRegionsOf } from "./causes/rows-offer.ts";
import { redSinceOf } from "../org-health/overdue-readings.ts";
import { declaredRegionFiles, regionCovers, splitRegionEntry } from "../region-paths.ts";
import { READY_LABEL, CLAIM_LABEL } from "../claims/claim-labels.ts";
import { claimRecordOf } from "../claims/claim-record.ts";
import { idleClaimantReading } from "../claims/idle-claimant.ts";
import { familyNumber } from "../arm-pr.ts";
import { readAgents } from "../herdr-agents.ts";
import { answerLabelRefusal } from "../answer-label-guard.ts";
import { boardTruthAudit, readBoardFacts, postDaysTable, proseAudit, readProseFacts } from "../board-truth-audit.ts";
import { editionDay } from "../board-discussion.ts";
import { idleWithOpenRowsReading, IDLE_REASONS } from "../idle-with-open-rows.ts";
import { roleBriefPath } from "../project-roles.ts";
import { waitingOn, fleetWaitingOn, notBeforeDate, todayIso } from "../waiting-condition.ts";
import { ANSWER_PREFIX, NEEDS_CHAIRMAN_LABEL, SESSION_PREFIX, LANE_PREFIX } from "../project-vocabulary.ts";
import { FLEET_IDLE_HOURS, PRIMARY_MILESTONE_LINE, SIGNALS, MILESTONE_CLOCK_MINUTES } from "../org-health/thresholds.ts";
import { readLatestMerge, primaryStandingSince, readTeamAccess, readReleaseRuns, readReleaseFailures, type SweepFact } from "../org-health/sweep-readings.ts";
import { orgHealthTick, readFleetBuildIncidents, milestoneClockReading, orgHealthOrders } from "../org-health/fleet-build-readings.ts";
import { shelvedCircles } from "../org-health/board-truth-and-access-readings.ts";
import { declaredClosedRows } from "../row-claim/file-overlap-rule.ts";
import { holdersOf, holdExcused } from "../pr-hold-state.ts";
import { withoutHold } from "../red-pr.ts";
import { subjectRef, subjectMention } from "../review/review-attribution.ts";
import { readRulings, unreadableLine, rulingTick } from "../ruling-record.ts";
import { homeProjectDeclaration, toolRepoIn } from "../project-config.ts";
import { readReleaseFacts, registryDistTags, remoteTagExists, splitHeldOnSatisfied, heldOnSatisfiedOrders, umbrellaEdges, umbrellaEdgeOrders } from "./held-on-satisfied-orders.ts";
import { referencesOf, waitItemOf, staleWaits, bareWaits, manualWaits, parseWaits, liftableHolds, isItemWait } from "../wait-condition.ts";
import { stallReasonOf, ownerOfPr, reviewGateOf } from "./pr-orders/pr-gate-readings.ts";
import { reviewHeadsOf } from "./pr-orders.ts";
import { claimedScopesOf, scopeAddedReadings, scopeAddedOrders } from "./scope-added-orders.ts";
import { idleHoldIncidents, idleHoldOrders } from "./idle-hold-incidents.ts";
import { GRAPHQL_SWEEP_MINUTES, OTHER_SCOPES_MEMORY, readOtherScopesMemory } from "./pacing.ts";
import { stateEntryPath } from "../host-config.ts";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { rows } from "../plugins/rows.ts";
import { attempt } from "../lib/attempt.ts";

/** Where the fleet watch writes the capture ledger (#2979), under the project checkout: `packages/control/src/fleet-watch.mjs`'s `DEFAULT_CAPTURES_STATE_PATH`. */
export const FLEET_CAPTURES_LEDGER = "runs/fleet-captures-state.json";

type LedgerWorker = { rises: { at: number; by: number }[]; lastRoseAt: number | null };

const isLedgerWorker = (worker: any) => Boolean(worker) && Array.isArray(worker.rises)
  && (worker.lastRoseAt === null || Number.isFinite(worker.lastRoseAt))
  && worker.rises.every((rise: any) => Boolean(rise) && Number.isFinite(rise.at) && Number.isFinite(rise.by));

/**
 * #3486 (slice 2b): HOW LONG A HOLDER MAY SIT IDLE ON A CLAIM THAT HAS MOVED NOTHING before the row is NAMED for it (`never-started`, `wait-premise-gone`).
 * MEASURED 2026-10-04 (a reading at a moment: re-derive before quoting), and read as the LAST commit a holder that is going to move still makes, not as a
 * multiple of a median: the median is 4 minutes, so "3 x median" would be 12 minutes, and a bound that short names a holder between two turns.
 *   POPULATION  33 rows closed by a merged pull request, the newest 45 merged of the project's own repository (`gh pr list --state merged --limit 45
 *               --json number,createdAt,mergedAt,commits,closingIssuesReferences`, a larger page is refused by GitHub's node limit), each with the
 *               newest `claimed by` record before its first commit (`gh issue list --state closed --limit 300 --json number,closedAt,comments`).
 *   THE GAP     claim record to the pull request's FIRST COMMIT: p50 / p75 / p90 / p95 / max = 4.0 / 8.3 / 50.4 / 77.0 / 101.4 min; claim to the pull
 *               request OPENING, for comparison: 26.7 / 43.8 / 62.9 / 103.4 / 133.6 (`IDLE_CLAIMANT_MINUTES`'s own 27-42 reading agrees).
 *   RESULT      77.0 is the p95, plus one tick (about 2 minutes) of margin, rounded to 80.
 * WHAT THIS DOES NOT PROVE: that 33 rows are the distribution (the thinnest of this file's three readings), nor that a holder was `idle` throughout
 * (`herdr` keeps no history). **IT IS BELOW `OVERDUE_ROW_MINUTES` (135) AND THE CLOCK DOES NOT YET READ IT AS A BOUND**: `boundOf` is in `org-health.ts`,
 * a file #3533 declares, so today it only decides whether a row the 135-minute clock raises is NAMED for the shape. #3495's 100 minutes is therefore
 * NOT raised by it (`outcome-clock.test.ts` says so), and the follow-up is `boundOf` reading a per-item bound.
 */
export const OVERDUE_IDLE_CLAIM_MINUTES = 80;
const IDLE_CLAIM_MS = OVERDUE_IDLE_CLAIM_MINUTES * 60_000;

/**
 * The reasons an idle claimed row is NAMED for, besides `claimed` and `held`. A LABEL on the alarm and never a condition for raising it. `NO_WAIT` (#3569) is
 * the general one: the holder is idle, nothing has moved for the bound, and it declares NO wait the gate can read (a row field, or a kind on a pull request
 * it owns), whether or not it once moved -- the two named shapes are the cases where the CAUSE is known.
 */
export const IDLE_CLAIM_REASON = Object.freeze({ NEVER_STARTED: "never-started", WAIT_PREMISE_GONE: "wait-premise-gone", NO_WAIT: "idle-no-wait" });

/**
 * `moves` is the claim-stall tick's reading of every claimed row (`ClaimFactsOfTick.moves`; `null` when that tick evaluated none), `agents` herdr's own
 * workspace listing (`null` when herdr could not be asked).
 */
export type Holders = { moves: Map<number, ClaimMoves> | null, agents: {label: string, status: string}[] | null, now: number };
export type ClaimMoves = import("./claim-stall-tick.ts").ClaimMoves;

export function claimedRowFacts(openRows: any[], claimedComments: any[], holders?: Holders): import("../org-health/overdue-readings.ts").OverdueCandidate[] {
  return claimedRowReadings(openRows, claimedComments, holders).items;
}

/**
 * #3486: EVERY CLAIMED ROW AS A CANDIDATE FOR THE OUTCOME CLOCK: the age runs from the NEWEST claim record (`claimRecordOf`, which is the claim and
 * not a release) and nothing but the row closing stops it. `claimedComments` is `readClaimedRowComments`'s page; a claimed row it does not carry, or
 * one with no claim record, is `since: null` -- an unknown, never young. The reason is `held` for a row carrying a `hold:` label and `claimed` otherwise,
 * and, when `holders` is given (slice 2b), the idle shape the row is in (`idleShapeOf`), which also gives the row ITS OWN bound, `OVERDUE_IDLE_CLAIM_MINUTES`
 * (#3569). `unknown` is why a shape could not be told, for `unread`.
 * @param openRows the open rows the tick read
 * @param claimedComments the comments of the claimed rows, one entry per row
 * @param holders whom the claimed rows are held by, when the caller asks
 */
function claimedRowReadings(openRows: any[], claimedComments: any[], holders?: Holders): { items: import("../org-health/overdue-readings.ts").OverdueCandidate[]; unknown: string[]; } {
  const commentsOf = new Map(claimedComments.map((row) => [Number(row.number), row.comments ?? []]));
  const unknown: string[] = [];
  const items = openRows.filter((row) => labelsOf(row).includes(CLAIM_LABEL)).map((row) => {
    const shape = holders === undefined ? null : idleShapeOf(row, holders);
    if (shape !== null && "unknown" in shape) unknown.push(shape.unknown);
    const base = labelsOf(row).some((label) => label.startsWith("hold:")) ? "held" : "claimed";
    const item = { kind: "row" as const, number: row.number, reason: base, owner: sessionOf(row), since: claimRecordOf(commentsOf.get(Number(row.number)) ?? [])?.at ?? null };
    return shape !== null && "reason" in shape ? { ...item, reason: shape.reason, boundMinutes: OVERDUE_IDLE_CLAIM_MINUTES } : item;
  });
  return { items, unknown };
}

/**
 * ONE CLAIMED ROW'S IDLE SHAPE: `{ reason }` when its holder is idle on a row nothing has moved, with NO wait the gate can read, naming why; `{ unknown }` when
 * the listing could not say whether the holder is idle (a refused or partial one -- never a clear and never a trip); `null` when the row is not in
 * question or its holder is working, waiting on a declared field, gone, or A STANDING SEAT (`familyNumber` is `null` for it: a standing seat idle between
 * orders is waiting for its next one, the normal state and not a stall, #3569). `idleSince` is the row's last move, so `idleClaimantReading`'s stall is "idle
 * NOW and nothing has moved for the bound": herdr keeps no history, so the real idle run is at least as short, and a holder that is BUSY now is never named.
 * THE HOLDER'S PULL REQUESTS ARE PASSED (#3569), so a review requested, checks pending, an approval the queue owns, `awaiting-evidence` and a `hold:` read as
 * the wait they are rather than as `pr-owned` silence; the two clocks stay separate (the pull request is its own item at its own bound).
 * @param row one claimed row of the tick's open rows
 * @param holders the claim moves, the herdr listing and the clock the tick holds
 */
function idleShapeOf(row: any, holders: Holders): { reason: string; } | { unknown: string; } | null {
  const touched = untouchedMoves(row.number, holders);
  const holder = sessionOf(row);
  if (touched === null || holder === null || familyNumber(holder) === null) return null;
  const reading = idleClaimantReading({ session: holder, waitKinds: waitKindsOf(row, holder, holders.now), prs: touched.moves.openPrs },
    { now: holders.now, agents: holders.agents, idleSince: touched.lastMove });
  if (reading.kind === "unknown") return { unknown: reading.why };
  return reading.kind === "stall" ? { reason: idleReasonOf(row, touched.moves) } : null;
}

/**
 * WHY AN IDLE HOLDER WITH NO READABLE WAIT IS NAMED: `wait-premise-gone` when the row still carries a `Not-before:` that `waitingOn` no longer holds (the
 * field is in the past, and it names the CAUSE, so it is asked first), `never-started` for a claim with no commit, push, comment or pull request of the
 * holder's, and `idle-no-wait` for every other holder that has moved before and then stopped with nothing declared.
 * @param row the claimed row, whose body may carry a `Not-before:` date
 * @param moves the holder's moves on the row
 * @param moves.commit the holder's last commit, `null` when it made none
 * @param moves.push the holder's last push, `null` when it made none
 * @param moves.comment the holder's last comment, `null` when it made none
 * @param moves.openPrs the holder's open pull requests
 */
function idleReasonOf(row: any, { commit, push, comment, openPrs }: ClaimMoves): string {
  if (notBeforeDate(row.body) !== null) return IDLE_CLAIM_REASON.WAIT_PREMISE_GONE;
  const neverStarted = commit === null && push === null && comment === null && openPrs.length === 0;
  return neverStarted ? IDLE_CLAIM_REASON.NEVER_STARTED : IDLE_CLAIM_REASON.NO_WAIT;
}

/**
 * The moves of a claimed row that is IN QUESTION for the idle shapes: read, not merged and untouched for `OVERDUE_IDLE_CLAIM_MINUTES`. A row owning a pull
 * request IS in question since #3569 (it used to be `pr-owned` and so never read): the holder's wait on that pull request is a fact `idleClaimantReading`
 * can read, and a holder idle on one with none is the stall. `null` for any row outside that, so neither the herdr listing nor a reading is spent on it.
 * @param number the row's number
 * @param holders the claim moves, the clock and the herdr listing the tick holds
 */
function untouchedMoves(number: number, holders: Holders): { moves: ClaimMoves; lastMove: number; } | null {
  const moves = holders.moves?.get(Number(number));
  if (moves === undefined || moves.mergedAt !== null) return null;
  const lastMove = Math.max(...[moves.claimedAt, moves.comment, moves.commit, moves.push].filter((at) => at !== null));
  return holders.now - lastMove >= IDLE_CLAIM_MS ? { moves, lastMove } : null;
}

/**
 * The wait kinds a claimed row DECLARES as fields, which `idleClaimantReading` counts: `claim-stall-tick.ts`'s `declaredWaitOf` plus its open `blockedBy`
 * edges, restated because that function is not exported and the file is not this row's Region. `answer:<the holder>` is not the holder's wait.
 * THE TICK'S `now` DECIDES WHETHER A `Not-before:` HOLDS, never the wall clock (`waitingOn` defaults to it), or a clock handed a time reads another day's wait.
 * @param row the claimed row
 * @param holder the holder's session, `null` when the row names none
 * @param now the tick's clock, in epoch milliseconds
 */
function waitKindsOf(row: any, holder: string | null, now: number): string[] {
  const today = todayIso(new Date(now));
  const waiting = waitingOn({ ...row, blockedBy: { nodes: [] } }, today, now) ?? fleetWaitingOn(row, today, now);
  const noKinds = waiting === null || (waiting.kind === "answer" && waiting.session === holder);
  const kind = noKinds ? [] : [waiting.kind === "date" ? "not-before" : waiting.kind];
  return [...kind, ...(labelsOf(row).includes(NEEDS_CHAIRMAN_LABEL) ? ["chairman"] : []), ...(openBlockers(row).length > 0 ? ["blocked-by"] : [])];
}

/**
 * How many referenced items one tick reads that the open lists do not already hold. A BOUND ON THE API SPEND, NOT A TARGET: a wait cites a
 * few anchors, and the incident that filed #2996 had about ten. A reference past the bound is simply unread -- an unknown, never closed.
 */
export const MAX_WAIT_READS = 30;

const epochOrNull = (iso: unknown): number | null => {
  const at = Date.parse(String(iso ?? ""));
  return Number.isFinite(at) ? at : null;
};

const PR_HOLD_ENTRY = fileURLToPath(new URL("../pr-hold.ts", import.meta.url));

/** #3479: the keys of the repositories the project declares for code, the first's empty key left out. */
const declaredRepoKeys = (): Set<string> => new Set(homeProjectDeclaration().code.map((entry) => entry.key).filter((key) => key !== ""));

/**
 * #2997: THE RULINGS THE TICK RE-READS. Cheap first: no unresolved ruling means NO read at all, so a quiet record costs the tick nothing. A ruling's single-reference
 * checks are read through `readRefFacts` (the open lists, then `gh api`), its population checks from the two lists the tick already holds; a refused list is `null`, which
 * a check reads as unknown and never as a pass. The line posted on the ruling's issue is the tick's one write besides the record.
 * An unreadable record is never read as no rulings: it abandons every ruling in it.
 * @param input the tick's reads and clock
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.now the tick's clock, in epoch milliseconds
 * @param opts the record folder, the command runner and the log, each defaulted
 * @param opts.stateDir the folder that keeps the rulings record
 * @param opts.run runs a `gh` command
 * @param opts.log writes a line for the caller
 */
export function rulingOrdersNow({ prsRead, openRowsRead, now }: { prsRead: any[] | null; openRowsRead: any[] | null; now: number; }, { stateDir = REVIEWER_STATE_DIR, run = defaultRun, log = (line) => process.stderr.write(`${line}\n`) }: { stateDir?: string; run?: (args: string[]) => string; log?: (line: string) => void; } = {}) {
  const record = readRulings(stateDir);
  if (record.status === "unreadable") { log(unreadableLine(stateDir)); return []; }
  const pending = record.rulings.filter((r) => !r.resolved);
  if (pending.length === 0) return [];
  const refs = pending.flatMap((r) => r.checks.flatMap((text) => parseWaits(`Waiting-for: ${text}`)))
    .filter(isItemWait).map((w) => ({ key: w.key, repo: w.repo, number: w.number }));
  const facts = readRefFacts({ refs, open: [...(prsRead ?? []), ...(openRowsRead ?? [])], run });
  const world = { rows: openRowsRead && openRowsRead.map((row) => waitItemOf(row, "row")), prs: prsRead && prsRead.map((pr) => waitItemOf(pr, "pr")), facts };
  return rulingTick({ stateDir, world, now, log, comment: (issue, line) => { rows().commentOnRow({ number: issue, body: line, run }); } });
}

/**
 * #2997: THE FACTS FOR A LIST OF REFERENCES, whoever named them -- a wait (#2996) or a ruling's check. The lookup is `readWaitFacts`'s own: the open lists first,
 * then one `gh api` call each up to `limit`; a reference neither held nor read is left OUT, which `conditionHolds` calls unknown.
 * An item of another repository is keyed `owner/repo#n`, so `#148` of one repository cannot answer for `#148` of another.
 * @param input the references to read and the lists the tick holds
 * @param input.refs the references, each with its key, repository and number
 * @param input.open the open pull requests and rows the tick holds
 * @param input.run runs a `gh` command
 * @param input.limit the most references read with one `gh api` call each
 */
export function readRefFacts({ refs, open, run, limit = MAX_WAIT_READS }: { refs: { key: string; repo: string | null; number: number; }[]; open: any[]; run: (args: string[]) => string; limit?: number; }): import("../wait-condition.ts").WaitFacts {
  const known: Record<string, import("../wait-condition.ts").RefFact> = {};
  for (const raw of open) known[raw.repoKey && raw.repo ? `${raw.repo}#${Number(raw.number)}` : `#${Number(raw.number)}`] = { state: "open", labels: (raw.labels ?? []).map((label: any) => String(label?.name ?? label)),
    resolvedAt: null, changedAt: epochOrNull(raw.updatedAt) };
  const items_: Record<string, import("../wait-condition.ts").RefFact> = {};
  let spent = 0;
  for (const ref of refs) {
    const held = Object.hasOwn(known, ref.key) ? known[ref.key] : null;
    const fact = held ?? (spent++ < limit ? readWaitRef(ref, run) : null);
    if (fact) items_[ref.key] = fact;
  }
  return { items: items_ };
}

/**
 * ONE REFERENCED ITEM'S STATE, or `null` when it could not be read: NEVER "closed" -- a refused read says nothing about the item.
 * @param ref the referenced item: its repository, `null` for the home one, and its number
 * @param ref.repo the repository, `null` for the home one
 * @param ref.number the item's number
 * @param run runs a `gh` command
 */
export function readWaitRef(ref: { repo: string | null; number: number; }, run: (args: string[]) => string = defaultRun) {
  try {
    return refFactOf(rows().waitRefOf({ repo: ref.repo ?? repoNow(), number: ref.number, run }));
  } catch {
    return null;
  }
}

/**
 * One item as `gh api repos/<r>/issues/<n>` states it, as a `RefFact`, or `null` for a state it does not know. `merged_at` is on a PULL
 * REQUEST's issue record only, and it is what tells a merge from a close.
 * @param raw the item's record as `gh api` returns it
 */
export function refFactOf(raw: any): import("../wait-condition.ts").RefFact | null {
  const labels = (raw?.labels ?? []).map((label: any) => String(label?.name ?? label));
  const changedAt = epochOrNull(raw?.updated_at);
  if (raw?.state === "open") return { state: "open", labels, resolvedAt: null, changedAt };
  if (raw?.state !== "closed") return null;
  return { state: raw.merged_at ? "merged" : "closed", labels, resolvedAt: epochOrNull(raw.merged_at) ?? epochOrNull(raw.closed_at), changedAt };
}

/**
 * Every repository the tick reads pull requests for (#4047): the project's own, then each keyed code repository the declaration lists.
 * The org's work lands in all of them (a row's code merges in `agent-org`), so its last merge is the latest of them.
 */
const mergeRepositories = (): string[] => [repoNow(), ...scopesOf([homeProjectDeclaration()]).flatMap((scope) => (scope.key !== "" && scope.code !== null ? [scope.code.repo] : []))];

/**
 * The facts a last-merge read becomes: a bare time (what a caller that names no repository hands back) or `{ at, repo }`.
 * @param read the last-merge read: a bare time, `{ at, repo }`, or `null`
 */
const lastMerge = (read: number | { at: number; repo: string; } | null): { lastMergedAt: number | null; lastMergedIn: string | null; } => (read !== null && typeof read === "object" ? { lastMergedAt: read.at, lastMergedIn: read.repo } : { lastMergedAt: read, lastMergedIn: null });

/** `orgHealthNow`'s seams for a test or the gate: each read or write this tick makes, which a caller that does not ask leaves OMITTED or `undefined`. */
type OrgHealthIo = {
  now?: number; lastMergedAt?: () => number | { at: number; repo: string; } | null; readCaptures?: (now: number) => ReturnType<typeof readFleetCaptures>;
  log?: (line: string) => void; readCopies?: () => null; readRefusals?: () => import("../org-health/claim-and-tick-readings.ts").ClaimRefusal[] | null; readLabJobs?: () => string[] | null; readWaits?: typeof waitTickFacts;
  release?: typeof releaseHoldViaModule; readHolderAgents?: typeof readAgents; readToolAgreement?: typeof import("../org-health/board-truth-and-access-readings.ts").readToolAgreement; readNodeStrips?: typeof import("../node-strips-types.ts").readNodeStrips;
  readMilestoneMoves?: typeof readMilestoneMoves;
  /** a11ign#5681: the board offers this tick made, handed to the canary (`orgHealthTick`); OMITTED is "does not ask" */
  onBoardTruthOffers?: (count: number | null) => void;
  readReleaseRuns?: () => import("../org-health/sweep-readings.ts").ReleaseRuns | null | undefined;
  readReleaseFailures?: () => import("../org-health/sweep-readings.ts").ReleaseFailureRead[] | null | undefined;
  raiseReleaseIncidents?: (reads: import("../org-health/sweep-readings.ts").ReleaseFailureRead[]) => void;
  readFleetBuildIncident?: () => import("../org-health/fleet-build-readings.ts").FleetBuildIncident[] | null | undefined;
  readReleaseBehind?: () => import("../release-behind-main.ts").RepoFact[] | null | undefined;
  readClassRepeat?: () => import("../class-repeat.ts").ClassRepeatFact | null | undefined;
  teamAccess?: () => import("../org-health/board-truth-and-access-readings.ts").TeamAccessFact | undefined;
  readBoardTruth?: (input: BoardTruthInput) => ReturnType<typeof boardTruthAudit> | null | undefined;
  /** agent-org#1135: the flags the code ships against the declarations; OMITTED is "does not ask", so only the live gate (`work-gate.ts`) reads the project's files */
  readFlagSwitches?: () => import("../flag-switch-ledger.ts").FlagLedger | null | undefined;
  /** agent-org#1208: the tick's own record state; OMITTED is "does not ask", so only the live gate (`work-gate.ts`) reads it */
  readTickRecord?: () => import("../work-tick-health.ts").TickRecordState | undefined;
  /** agent-org#1208: the tick wall p50/p95 and the `tick-overran` wakes per day; `null` is a refused read, OMITTED is "does not ask" */
  readTickHealth?: () => import("../work-tick-health.ts").TickHealth | null | undefined;
  /** agent-org#1418: each declared repository's last whole read; OMITTED is "does not ask", and only the live gate (`work-gate.ts`) asks, on a webhook host */
  readSweeps?: () => SweepFact | undefined;
  /** agent-org#1667: the named classed-OUTSIDE pull requests for the `session-pr-classed-outside` reading; OMITTED is "does not ask", and only the live gate (`work-gate.ts`) hands it over */
  readSessionPrOutside?: () => import("../org-health/hold-and-rerun-readings.ts").SessionPrOutsideFact | undefined;
};

const MS_PER_MINUTE = 60_000;
/** How many pages of 100 the exact-start read takes before it says it cannot see far enough (#4295). */
const MOVE_PAGES = 3;
const MOVE_PAGE_SIZE = 100;

/** #4295: THE `ALSO TRIPPED` LINE `orgHealthOrders` ends a prompt with, read and rewritten here because the exact start can change whether the milestone clock is among them. */
const ALSO_TRIPPED = /\nALSO TRIPPED \(\d+\): ([^\n]*)\.$/;
const alsoTrippedOf = (prompt: string) => ALSO_TRIPPED.exec(prompt)?.[1].split(", ") ?? [];
const withAlsoTripped = (prompt: string, signals: string[]) =>
  prompt.replace(ALSO_TRIPPED, "") + (signals.length === 0 ? "" : `\nALSO TRIPPED (${signals.length}): ${signals.join(", ")}.`);

export type BoardTruthInput = { openRowsRead: any[], claimedComments?: any[] | null, waitFacts: import("../wait-condition.ts").WaitFacts | null, now: number };

/**
 * The times `answer:<session>` was added to the row, from the `labeled` events `readProseFacts` already read for every row holding a handoff.
 * @param prose the prose read, whose label events are kept
 * @param prose.proseEvidence the read's label events, `null` when it was not read
 * @param number the row's number
 * @param session the session the label names
 */
const labelledAtOf = (prose: { proseEvidence?: { labelEvents: { number: number; label: string; createdAt: string; }[]; } | null; }, number: number, session: string): string[] =>
  (prose.proseEvidence?.labelEvents ?? []).filter((e) => e.number === number && e.label === `${ANSWER_PREFIX}${session}`).map((e) => e.createdAt);

/**
 * #4045: READ THE BOARD AGAINST REALITY AND POST THE DAY'S TABLE: the gate's `readBoardTruth`. The closed rows, the merged PRs and the herdr listing are read here (each a
 * refused read is `null`, unread); everything else is the tick's. THE POST IS BEST EFFORT AND NEVER STOPS THE TICK: a failure is said on stderr (the next tick asks again,
 * since the record is the state) and the audit is returned all the same, because the signal does not depend on the post.
 * @param input the board inputs the tick holds
 * @param input.openRowsRead the open rows the tick read
 * @param input.claimedComments the comments of the claimed rows
 * @param input.waitFacts the wait facts, `null` when unread
 * @param input.now the tick's clock, in epoch milliseconds
 * @param opts the repository, runner, listing, post and log, each defaulted
 * @param opts.repo the repository the board is in
 * @param opts.run runs a `gh` command
 * @param opts.agents reads the herdr listing
 * @param opts.post posts the day's table
 * @param opts.log writes a line for the caller
 */
export function boardTruthNow({ openRowsRead, claimedComments, waitFacts, now }: BoardTruthInput, { repo = repoNow(), run = defaultRun, agents = readAgents, post = postDaysTable, log = (line) => process.stderr.write(`${line}\n`) }: { repo?: string; run?: (args: string[]) => string; agents?: typeof readAgents; post?: typeof postDaysTable; log?: (line: string) => void; } = {}) {
  const audit = readBoardTruthAudit({ openRowsRead, claimedComments, waitFacts, now }, { repo, run, agents });
  postBoardTruth(audit, { now, repo, run, post, log });
  return audit;
}

/**
 * agent-org#1209 (read step): THE AUDIT OF THE BOARD AGAINST REALITY, with NO POST. The closed rows, the merged PRs and the herdr listing are read here, each a refused
 * read is `null`, unread. `postBoardTruth` is the step that posts what this returns; `boardTruthNow` is the two in order, as the gate has always called it.
 * @param input the board inputs the tick holds
 * @param input.openRowsRead the open rows the tick read
 * @param input.claimedComments the comments of the claimed rows
 * @param input.waitFacts the wait facts, `null` when unread
 * @param input.now the tick's clock, in epoch milliseconds
 * @param opts the repository, runner and listing, each defaulted
 * @param opts.repo the repository the board is in
 * @param opts.run runs a `gh` command
 * @param opts.agents reads the herdr listing
 */
export function readBoardTruthAudit({ openRowsRead, claimedComments, waitFacts, now }: BoardTruthInput, { repo = repoNow(), run = defaultRun, agents = readAgents }: { repo?: string; run?: (args: string[]) => string; agents?: typeof readAgents; } = {}) {
  const { openRows, commentsComplete } = boardRowsOf(openRowsRead, claimedComments);
  const read = readBoardFacts(repo, { run, agents, now, openRows, waitFacts });
  return boardTruthAudit(commentsComplete ? read : { ...read, liveSessions: null });
}

/**
 * #4045: THE OPEN ROWS AS THE AUDIT READS THEM: the tick's list has no `state` and no `comments`, and `claimedComments` (`readClaimedRowComments`) holds the comments of the
 * claimed rows only. `liveSessions` is read only when every claimed row has its comments: a claimed row without them would read as "no claim record", so a refused or
 * capped page would call a live claim dead.
 * @param openRowsRead the open rows the tick read
 * @param claimedComments the comments of the claimed rows, `null` or omitted when refused or not read
 */
export function boardRowsOf(openRowsRead: any[], claimedComments: any[] | null | undefined): { openRows: any[]; commentsComplete: boolean; } {
  const byNumber = new Map((claimedComments ?? []).map((r) => [r.number, r.comments]));
  const openRows = openRowsRead.map((row) => ({ ...row, state: "OPEN", comments: byNumber.get(row.number) ?? [] }));
  const claimed = openRows.filter((row) => row.labels.some((label: { name: string; }) => (label.name ?? label) === CLAIM_LABEL));
  return { openRows, commentsComplete: claimed.every((row) => byNumber.has(row.number)) };
}

/**
 * agent-org#1209 (effect step): POST THE DAY'S TABLE for `audit`, and label the prose findings' rows (`readProseAndOrder`, inside `postDaysTable`). BEST EFFORT: a failure
 * is said on `log` and never reaches the tick, since the next tick asks again.
 * @param audit the audit to post
 * @param opts the clock and the seams for the post
 * @param opts.now the tick's clock, in epoch milliseconds
 * @param opts.repo the repository the board is in
 * @param opts.run runs a `gh` command
 * @param opts.post posts the day's table
 * @param opts.log writes a line when the post fails
 */
export function postBoardTruth(audit: ReturnType<typeof boardTruthAudit>, { now, repo = repoNow(), run = defaultRun, post = postDaysTable, log = (line) => process.stderr.write(`${line}\n`) }: { now: number; repo?: string; run?: (args: string[]) => string; post?: typeof postDaysTable; log?: (line: string) => void; }): void {
  const posted = attempt(() => post({ audit, day: editionDay(new Date(now)), repo, run, now, readProse: readProseAndOrder({ repo, log }) }));
  if (!posted.ok) log(`board-truth: the day's table was not posted (${posted.error instanceof Error ? posted.error.message.split("\n")[0] : posted.error}); the next tick asks again`);
}

/**
 * #4250: THE FLAG SENDS THE ORDER. A handoff written as a sentence (`handoff-in-prose`) or a reading with no `Defect-row:` line moves nobody from a table read once a day, so each finding's
 * row gets `answer:<route>` (`proseAudit` raises exactly those two questions; the session the comment's first words name, else the row's owner), ONCE per row and route however many comments name it. This wraps `readProseFacts` because
 * `postDaysTable` calls it exactly once per edition day, after its ask finds the table absent: a second tick that finds the table posted reads no comments and labels nothing. THE LABEL GOES
 * BEFORE THE TABLE and `POST /issues/{n}/labels` is idempotent (and creates a label that does not exist yet, which `--add-label` refuses), so a table that fails to post is retried
 * without a second label. An unreadable comment list is `null` and labels nothing, as it posts no table. One label that is refused is said on `log` and the rest still go.
 * #4679: EVERY LABEL ASKS `answerLabelRefusal` FIRST. The comment read covers ALL rows of the last day, closed ones included, and `followedUp` counts only the same author's label within 15
 * minutes, so each edition day re-raised handoffs already answered and cleared: 56 `answer:` labels on closed and answered rows at 2026-10-09T23:00Z, each waking its owner with nothing to answer.
 * A closed row, a row whose newest comment asks that session nothing, a row already labelled since its newest comment, and a row that could not be read are each said on `log` and not labelled.
 * @param opts the repository and the log
 * @param opts.repo the repository the labels go in
 * @param opts.log writes a line for each refused label
 */
function readProseAndOrder({ repo, log }: { repo: string; log: (line: string) => void; }): typeof readProseFacts {
  return (input) => {
    const prose = readProseFacts(input);
    if (prose === null) return null;
    const audited = proseAudit(prose);
    const owed = new Map(audited.findings.map((f) => [`${f.number} ${f.route}`, f]));
    for (const { number, route } of owed.values()) {
      const facts = readLabelFacts({ run: input.run, repo, number });
      const refusal = facts === null ? "the row's state and newest comment could not be read" : answerLabelRefusal({ ...facts, session: route, labelledAt: labelledAtOf(prose, number, route) });
      if (refusal !== null) { log(`board-truth: ${ANSWER_PREFIX}${route} was not added to #${number}: ${refusal}`); continue; }
      const added = attempt(() => rows().addLabelToRowByApi({ repo, number, label: `${ANSWER_PREFIX}${route}`, run: input.run }));
      if (!added.ok) log(`board-truth: ${ANSWER_PREFIX}${route} was not added to #${number} (${added.error instanceof Error ? added.error.message.split("\n")[0] : added.error})`);
    }
    return prose;
  };
}

/**
 * #4679: WHAT THE GUARD NEEDS OF A ROW, read where the label is written. `readProseFacts` rows carry no state and only the org accounts' comments of the last day, so the row's own state and its
 * NEWEST comment (by anyone) are read here: two REST calls (the issue, then the comments page holding the last one), spending the core pool, for each row that is about to be labelled.
 * `null` is a row that could not be read, which is unknown and never "open with a question".
 * @param input the row to read and the runner
 * @param input.run runs a `gh` command
 * @param input.repo the row's repository
 * @param input.number the row's number
 */
function readLabelFacts({ run, repo, number }: { run: (args: string[]) => string; repo: string; number: number; }): { state: string; lastComment: { body: string; createdAt: string; } | null; } | null {
  try {
    return rows().rowStateAndNewestComment({ repo, number, run });
  } catch {
    return null;
  }
}

/**
 * agent-org#1225: THE GH READS `orgHealthNow` makes that are not effects, ASKED TOGETHER by `readWithFirstWaveTogether` (the wave `readLanes` uses). The effects stay
 * inside `orgHealthNow`, AFTER these reads and on the data they read, each once: the release incidents (`raiseReleaseIncidents`), the hold releases the lifts make, and the board
 * post. Class repeat is an effect (it files rows), so it stays out of the wave. `releaseFailures` takes the project's runs the wave just read (`known`), as it always did.
 * `onReleaseRuns` hands the project's runs to the canary, which costs no second call.
 * The herdr listing is read once, outside the rehearsal, because `readBoardFacts` would list the herdr agents again inside it.
 * @param args what `orgHealthNow` takes first
 * @param io the seams `orgHealthNow` takes second
 * @param gh the repository, the open rows, the claimed rows' comments, the clock and the hooks the release and board reads report to
 * @param gh.repo the repository the reads are for
 * @param gh.openRowsRead the open rows, `null` when refused
 * @param gh.claimedComments the comments of the claimed rows
 * @param gh.now the tick's clock, in epoch milliseconds
 * @param gh.onReleaseRuns hears the project's release runs
 * @param gh.onBoardTruthOffers hears the board offers the tick made
 */
export function orgHealthTogether(args: Parameters<typeof orgHealthNow>[0], io: Parameters<typeof orgHealthNow>[1], gh: { repo: string; openRowsRead: any[] | null | undefined; claimedComments?: any[] | null; now: number; onReleaseRuns?: (runs: import("../org-health/sweep-readings.ts").ReleaseRuns | null) => void; onBoardTruthOffers?: (count: number | null) => void; }) {
  const openRowsRead = gh.openRowsRead ?? null;
  const herdr = openRowsRead === null ? null : readAgents();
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
 * agent-org#1225: THE BOARD'S GH READS, ASKED AHEAD OF THE LIFTS. `readBoardFacts` makes the closed rows, the merged pull requests and the herdr listing; it only CARRIES
 * `waitFacts`, so that input (which waits on the lifts, an effect) is left out here and given to `boardTruthOf`. `agents` is the listing the caller already read, so the wave's rehearsal does not read herdr twice.
 * @param input the board's read inputs
 * @param input.openRowsRead the open rows the tick read
 * @param input.claimedComments the comments of the claimed rows
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.repo the repository the board is in
 * @param input.run runs a `gh` command
 * @param input.agents returns the herdr listing
 */
export function readBoardGh({ openRowsRead, claimedComments, now, repo, run, agents }: { openRowsRead: any[]; claimedComments?: any[] | null; now: number; repo: string; run: (args: string[]) => string; agents: () => ReturnType<typeof readAgents>; }) {
  const { openRows, commentsComplete } = boardRowsOf(openRowsRead, claimedComments);
  return { commentsComplete, facts: readBoardFacts(repo, { run, agents, now, openRows, waitFacts: null }) };
}

/**
 * agent-org#1225: the board truth step `boardTruthNow` always was, from the reads: the audit, then the post.
 * @param gh the board reads `readBoardGh` made
 * @param input the tick's board inputs
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.waitFacts the wait facts the lifts left, `null` when unread
 * @param opts the repository the board is in
 * @param opts.repo the repository, `repoNow()` by default
 */
export function boardTruthEffect(gh: ReturnType<typeof readBoardGh>, { now, waitFacts }: BoardTruthInput, { repo = repoNow() }: { repo?: string; } = {}) {
  const audit = boardTruthOf(gh, waitFacts);
  postBoardTruth(audit, { now, repo });
  return audit;
}

/**
 * agent-org#1225: THE AUDIT `readBoardTruthAudit` returns, from the reads `readBoardGh` made and the `waitFacts` the lifts left (the same two choices: no comments complete, no live sessions).
 * @param reads the board reads `readBoardGh` made
 * @param reads.commentsComplete whether every claimed row's comments were read
 * @param reads.facts the board facts `readBoardFacts` returned
 * @param waitFacts the wait facts the lifts left, `null` when unread
 */
export function boardTruthOf({ commentsComplete, facts }: ReturnType<typeof readBoardGh>, waitFacts: BoardTruthInput["waitFacts"]) {
  const read = { ...facts, waitFacts };
  return boardTruthAudit(commentsComplete ? read : { ...read, liveSessions: null });
}

/**
 * #4295: WHEN THE PRIMARY MILESTONE LAST HAD A CLAIM END, A ROW CLOSE OR A PULL REQUEST CLOSE, from GitHub's own event stream and no ledger of ours. Three reads, none of them on a healthy tick (`exactMilestoneClock`):
 * the tracker's issue events (a `closed` event of a milestone row, or an `unlabeled` of `session:*` or the claim label: a claim released with NO merge), and each declared repository's recently updated closed pull requests
 * (one that declares it closes an OPEN row of the milestone, merged or not: a PR closed unmerged leaves its row open, so no event of the row carries it). `at` is the latest of them inside the window, `null` when
 * nothing happened in it (the caller's start then stays the proxy); the whole answer is `null` when any read was refused or did not reach back to `since`, which is UNKNOWN and never a clear one.
 * @param input the milestone the moves are read for, its open rows and the window's start
 * @param input.primary the primary milestone's number
 * @param input.openRows the milestone's open rows, whose closes a pull request may carry
 * @param input.since `since` is the earliest instant that could still matter: `now` minus the clock's bound
 * @param seams the reads' seams: the runner, the tracker and the repositories
 * @param seams.run runs a `gh` command and returns what it printed
 * @param seams.tracker the tracker repository whose issue events are read
 * @param seams.repos the declared repositories whose recently updated closed pull requests are read
 */
export function readMilestoneMoves({ primary, openRows, since }: { primary: number; openRows: number[]; since: number; }, { run = defaultRun, tracker = repoNow(), repos = mergeRepositories() }: { run?: (args: string[]) => string; tracker?: string; repos?: string[]; } = {}): { at: number | null; } | null {
  const events = newestSince((page) => rows().issueEventsPage({ repo: tracker, page, pageSize: MOVE_PAGE_SIZE, run }), { since });
  if (events === null) return null;
  const moves = events.filter((e) => !e.pr && e.milestone === primary
    && (e.event === "closed" || (e.event === "unlabeled" && (e.label.startsWith(SESSION_PREFIX) || e.label === CLAIM_LABEL)))).map((e) => Date.parse(e.at));
  const owned = new Set(openRows);
  for (const repo of repos) {
    const closed = newestSince((page) => rows().closedPullsPage({ repo, page, pageSize: MOVE_PAGE_SIZE, run }), { since });
    if (closed === null) return null;
    closed.forEach((c) => {
      if (declaredClosedRows(c.body, { prRepo: repo, trackerRepo: tracker }).some((n) => owned.has(n))) moves.push(Date.parse(c.closedAt));
    });
  }
  const inWindow = moves.filter((at) => Number.isFinite(at) && at >= since);
  return { at: inWindow.length === 0 ? null : Math.max(...inWindow) };
}

/**
 * #4295: THE NEWEST-FIRST LIST THE CODE HOST PAGES (`readPage`), PAGE BY PAGE, UNTIL IT REACHES BACK TO `since`. Each item is projected to `{ at, ... }` (epoch-able ISO `at`, the field the list is sorted on). Returns the items, or `null`
 * when a page was refused, unparseable, or the pages ran out before the list reached `since`: an item older than the window cannot matter, but one the pages never reached might, so that is UNKNOWN and not "nothing".
 */
function newestSince(readPage: (page: number) => unknown, { since }: { since: number; }): any[] | null {
  const items = [];
  for (let page = 1; page <= MOVE_PAGES; page++) {
    let pageRows;
    try {
      pageRows = readPage(page);
    } catch {
      return null;
    }
    if (!Array.isArray(pageRows)) return null;
    items.push(...pageRows);
    const oldest = pageRows.length === 0 ? NaN : Date.parse(pageRows[pageRows.length - 1].at);
    if (pageRows.length < MOVE_PAGE_SIZE || oldest <= since) return items;
  }
  return null;
}

/**
 * The waits are read before the readings, because a hold's excuse is a question about its condition; a refused list (`null`) keeps the hold's label-only excuse, and the two wait readings say unknown.
 * The release runs are read first, because the per-repository read reuses them, and the release failures are read once, because the facts and the incident share them.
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
  const waits = liftedWaits(readWaits({ prsRead: prsRead === null ? null : [...prsRead, ...keyedPrsRead], openRowsRead, now }), { now, release });
  const { holdStands, stale } = waitStanding(waits, now);
  const shelved = prsRead === null || readyRead === null ? null : shelvingListOf(decideArgs);
  const milestoneClock = openRowsRead === undefined ? undefined : milestoneClockFact({ openRowsRead, prsRead, keyedPrsRead, now, declaration: homeProjectDeclaration() });
  const releaseRuns = readReleaseRuns();
  const releaseFailures = readReleaseFailures();
  if (Array.isArray(releaseFailures)) raiseReleaseIncidents(releaseFailures);
  const facts = {
    now,
    ...lastMerge(lastMergedAt()),
    ...landedFactsOf({ prs, prsRead, readyRead, openRowsRead, claimedComments, decideArgs, decided, held, holdStands, stale, required, claimFacts, readHolderAgents, now, primaryDrift, claimRefusals }),
    ...rowsFactsOf({ prsRead, keyedPrsRead, readyRead, openRowsRead, pools, waits, now, readCaptures, readLabJobs, shelved, milestoneClock }),
    ...accessFactsOf({ readToolAgreement, readNodeStrips, releaseRuns, releaseFailures, readFleetBuildIncident, readReleaseBehind, readClassRepeat }),
    ...gateFactsOf({ teamAccess, readFlagSwitches, readTickRecord, readSweeps, readTickHealth, readSessionPrOutside, readBoardTruth, openRowsRead, claimedComments, waits, now }),
  };
  const proxyReadings = orgHealthTick(facts, tickIoOf({ log, readCopies, readRefusals, onBoardTruthOffers }));
  const readings = exactMilestoneClock({ orders: proxyReadings, fact: milestoneClock, now, merge: facts, readMoves, log });
  return ordersOf({ readings, stale, waits, openRowsRead, claimedComments, prsRead, keyedPrsRead, now });
}

/** The seam readers that ask nothing: the default for every reader the io did not name (#3533 and friends). */
const noRead = () => undefined;

/**
 * The real captures read at an instant, the default for `readCaptures`.
 * @param at the instant to read the fleet's captures at
 */
const capturesReadAt = (at: number) => readFleetCaptures({ now: at });

/** The real team-level read, the default for `teamAccess` (#3634). */
const teamAccessRead = () => readTeamAccess(defaultRun);

/**
 * The tick's seams with their defaults applied: every reader the io did not name falls to the real one, except the exact-start
 * read, which is the real one exactly when the merge read is real (#4295).
 *
 * @param io the tick's injected readers, as the caller gave them
 */
function ioSeamsOf(io: OrgHealthIo) {
  const { now = Date.now(), lastMergedAt = () => readLatestMerge(defaultRun, mergeRepositories()), readCaptures = capturesReadAt, log, readCopies, readRefusals, onBoardTruthOffers,
    readLabJobs = dispatchedLabJobsOrSay, readWaits = waitTickFacts, release, readHolderAgents = readAgents, readSessionPrOutside,
    readMilestoneMoves: readMoves = io.lastMergedAt === undefined ? readMilestoneMoves : undefined } = io;
  return { now, lastMergedAt, readCaptures, log, readCopies, readRefusals, onBoardTruthOffers, readLabJobs, readWaits, release, readHolderAgents, readSessionPrOutside, readMoves, ...accessSeamsOf(io), ...gateSeamsOf(io) };
}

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

/** Every seam {@link ioSeamsOf} gives `orgHealthNow` after its defaults are applied. */
type HealthSeams = ReturnType<typeof ioSeamsOf>;

/** The landed facts' readings: the reads, the decision's args, and the waits' standing. */
type LandedFactsSeams = Readonly<{
  prs: any[]; prsRead: any[] | null; readyRead: any[] | null; openRowsRead: any[] | null; claimedComments: any[] | null | undefined; decideArgs: any; decided: any[];
  held: { subject: string; }[] | undefined; holdStands: ((pr: any) => boolean) | undefined; stale: import("../wait-condition.ts").StaleWait[];
  required: any; claimFacts: any; readHolderAgents: typeof readAgents; now: number; primaryDrift: any; claimRefusals: any;
}>;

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
    ...(openRowsRead !== undefined && { stateRows: openRowsRead }),
    ...(openRowsRead !== undefined && { idle: idleFact({ openRowsRead, prsRead, readyRead, shelved, now }) }),
    ...(openRowsRead !== undefined && { shelvedCircle: shelvedCircleFact({ openRowsRead, prsRead, keyedPrsRead, shelved }) }),
    ...(milestoneClock !== undefined && { milestoneClock }),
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
    ...factOrNothing("nodeStrips", seams.readNodeStrips()),
    ...factOrNothing("releaseRuns", seams.releaseRuns),
    ...(seams.releaseFailures !== undefined && { releaseFailures: seams.releaseFailures }),
    ...factOrNothing("fleetBuildIncident", seams.readFleetBuildIncident()),
    ...factOrNothing("releaseBehind", seams.readReleaseBehind()),
    ...factOrNothing("classRepeat", seams.readClassRepeat()),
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
    ...factOrNothing("teamAccess", seams.teamAccess()),
    ...factOrNothing("flagSwitches", seams.readFlagSwitches()),
    ...factOrNothing("tickRecord", seams.readTickRecord()),
    ...factOrNothing("sweeps", seams.readSweeps()),
    ...factOrNothing("tickHealth", seams.readTickHealth()),
    ...(seams.readSessionPrOutside && { sessionPrOutside: seams.readSessionPrOutside() }),
    ...boardTruthFact({ openRowsRead: seams.openRowsRead, claimedComments: seams.claimedComments, waitFacts: seams.waits?.facts ?? null, now: seams.now }, seams.readBoardTruth),
  };
}

/** The ledger's seams `tickIoOf` hands to `orgHealthTick`, as the caller gave them. */
type TickIoSeams = Readonly<Pick<HealthSeams, "log" | "readCopies" | "readRefusals" | "onBoardTruthOffers">>;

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
    ...idleHoldOrders(idleHoldIncidents({ prs: prsRead === null ? null : [...prsRead, ...keyedPrsRead], facts: waits?.facts ?? null, now, repo: repoNow() }), cap)];
}

/**
 * #4045: THE `boardTruth` FACT, from the rows the tick already read. OMITTED when the caller passes no open rows (it does not ask), `null` when the open-row read was
 * refused (unknown, never "nothing disagrees"), else the audit `read` makes.
 * @param input the tick's board inputs
 * @param input.openRowsRead the open rows the tick read, `undefined` when it does not ask
 * @param input.rest the rest of the board inputs
 * @param read makes the audit from the inputs
 */
export function boardTruthFact({ openRowsRead, ...rest }: Omit<BoardTruthInput, "openRowsRead"> & { openRowsRead: any[] | null | undefined; }, read: (input: BoardTruthInput) => ReturnType<typeof boardTruthAudit> | null | undefined): { boardTruth?: ReturnType<typeof boardTruthAudit> | null; } {
  if (openRowsRead === undefined) return {};
  const audit = openRowsRead === null ? null : read({ openRowsRead, ...rest });
  return audit === undefined ? {} : { boardTruth: audit };
}

/**
 * #4295: THE MILESTONE CLOCK STARTS AT THE REAL LAST MOVE, not at the last merge. The tick's proxy (`lastMergedAt`) is later than the milestone's own last claim or pull request ending whenever
 * anything else merged, and EARLIER than it when a claim was released or a pull request closed with no merge: it then trips an idle milestone that moved 30 minutes ago. So when the proxy has
 * ALREADY tripped (the only path that would alarm) ONE conditional read (`readMilestoneMoves`) takes the later of the proxy and the milestone's latest move and the reading is made again.
 * A HEALTHY TICK MAKES NO EXTRA CALL: a clear or unknown proxy reading returns the orders untouched. A refused or too-short read is UNKNOWN (said on `log`, no order), never clear.
 * @param input the tick's orders and the clock's facts
 * @param input.orders the proxy's readings
 * @param input.fact the milestone clock fact, `undefined` when the tick does not ask
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.merge the last merge the tick read
 * @param input.merge.lastMergedAt the last merge's time, `null` when none
 * @param input.readMoves the exact-start read, `undefined` when the caller does not ask
 * @param input.log writes a line when the reading is unknown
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
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // an unreadable result is UNKNOWN, said below
  }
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

/**
 * #2980: WHAT THE FLEET CAPTURED IN THE LAST `FLEET_IDLE_HOURS`, read from the ledger `fleet-watch.mjs` keeps (#2979), as
 * `{ captures24h, lastCaptureAt }`.
 *
 * READ HERE, NOT IMPORTED: `readCaptureTimes` lives in `packages/control`, and `agent-org-outward-edges.test.ts` (#2658) forbids the
 * tool importing the product tree. The ledger's field names are therefore a contract between two files, and
 * `org-health-fleet-wiring.test.ts` runs both over the same ledger so a rename on either side is red.
 *
 * THREE ANSWERS, AND THE TWO NON-VALUES ARE NOT THE SAME. `null` is a stated unknown: the file is missing or corrupt (one bad worker
 * entry makes the whole file null, as in the writer, because an empty ledger would answer "zero captures", a claim about the fleet nobody
 * read). `undefined` is NO READING: the ledger is YOUNGER than the window and holds no capture, and a zero from a ledger started a
 * minute ago is not a day of idleness -- but it is not a fault either, and `orgHealthReadings` reads an omitted fleet as silent, so
 * the first day does not log an UNKNOWN every tick for `repeating-lines.ts` to offer at 30 ticks (`copiesToCompare`'s reason). A capture
 * inside a young ledger is still a capture.
 * @param input the clock, the ledger's path and its reader
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.path the capture ledger's file
 * @param input.read reads the file's text
 */
export function readFleetCaptures({ now, path = join(REPO_CHECKOUT, FLEET_CAPTURES_LEDGER), read = readFileSync }: { now: number; path?: string; read?: (path: string, encoding: "utf8") => string; }): { captures24h: number; lastCaptureAt: number | null; } | null | undefined {
  try {
    const ledger = JSON.parse(read(path, "utf8"));
    const workers = ledger?.workers;
    const isMalformedLedger = !Number.isFinite(ledger?.since) || !workers || typeof workers !== "object" || Array.isArray(workers)
      || !Object.values(workers).every(isLedgerWorker);
    if (isMalformedLedger) return null;
    const windowMs = FLEET_IDLE_HOURS * HOUR_MS;
    const all = Object.values(workers) as LedgerWorker[];
    const captures24h = all.flatMap((w) => w.rises).filter((rise) => now - rise.at < windowMs).reduce((sum, rise) => sum + rise.by, 0);
    const rose = all.flatMap((w) => (w.lastRoseAt === null ? [] : [w.lastRoseAt]));
    if (captures24h === 0 && now - ledger.since < windowMs) return undefined;
    return { captures24h, lastCaptureAt: rose.length ? Math.max(...rose) : null };
  } catch {
    return null;
  }
}

/**
 * #2980: WHAT WAITS FOR THE FLEET, for `fleetIdleReading`: the open `fleet-gated` rows nothing else stops -- `fleetBatchRows`' own
 * selection, so this and `fleet-batch-due` cannot disagree about which rows are waiting. `openRows` is the RAW read, `null` for a
 * refusal, and that is `null` here: an empty list would read as "nobody is waiting".
 *
 * #3007: `labJobs` IS THE LAB JOBS DISPATCHED AND NOT YET ENDED (`dispatchedLabJobsOrSay`), `null` for a refused read. It was always `[]` while
 * the gate read only the jobs that ENDED, so a fleet idle with only a lab job waiting never tripped. A refused job read is not "no
 * jobs": with rows waiting the answer is still known (they trip alone, and the jobs are not claimed empty), and with none it is `null`,
 * unknown. OMITTED is `[]`, the one-argument form the row-only callers use.
 */
export function fleetWaitingFacts(openRows: any[] | null, labJobs: string[] | null = []): { rows: number[]; labJobs: string[]; } | null {
  if (openRows === null) return null;
  const rows = fleetBatchRows(openRows).map((row) => Number(row.number));
  return labJobs === null && rows.length === 0 ? null : { rows, labJobs: labJobs ?? [] };
}

/**
 * #3486: THE OUTCOME CLOCK'S FACTS: the PRs and, when the tick holds the claimed rows' comments, the rows. `claimedComments` is `undefined` for a caller
 * that does not ask (silent: the rows are not clocked), and `null` for a refused read (a stated unknown). An open list that was refused clocks
 * nothing and says so; a refused PR list is `items: null`. `holders` (slice 2b) is whom the rows are held by: omitted, the rows are named `claimed`/`held`
 * only; `moves: null` is a claim-stall tick that read no claim, and a listing herdr could not give is `unread` -- said when some row needed it.
 * @param input the rows, pull requests and claim facts the tick holds
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.claimedComments the claimed rows' comments, `undefined` when the caller does not ask
 * @param input.required the checks the gate requires
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.holders whom the claimed rows are held by, when the caller asks
 */
export function overdueFacts({ prsRead, openRowsRead, claimedComments, required, now, holders }: { prsRead: any[] | null; openRowsRead: any[] | null; claimedComments?: any[] | null; required: string[] | null; now: number; holders?: Holders; }): { items: import("../org-health/overdue-readings.ts").OverdueCandidate[] | null; unread: string[]; } {
  if (prsRead === null) return { items: null, unread: [] };
  const prs = stalledPrFacts(prsRead, required, { now });
  if (claimedComments === undefined) return { items: prs, unread: [] };
  if (openRowsRead === null) return { items: prs, unread: ["the open rows"] };
  if (claimedComments === null) return { items: prs, unread: ["the claimed rows' comments"] };
  const rows = claimedRowReadings(openRowsRead, claimedComments, holders);
  const unread = holders !== undefined && holders.moves === null && rows.items.length > 0 ? ["the claim-stall tick's reading of the claimed rows"] : [];
  return { items: [...prs, ...rows.items], unread: rows.unknown.length > 0 ? [...unread, "the herdr listing"] : unread };
}

/**
 * #3486: EVERY OPEN PR AS A CANDIDATE FOR THE OUTCOME CLOCK, whatever state it is in -- held, drafted, armed, red, conflicted: NOTHING IS FILTERED OUT,
 * which is the point (the classifier's two "not a stall" answers used to drop exactly the PRs whose reason had gone). THE REASON IS `stallReasonOf`'s,
 * the same function that decides who is ordered, and it is only a LABEL on the alarm. The clock starts at the PR's `createdAt` and costs NO read:
 * `pr list` already carries it, where the quiet-time version it replaced asked one `gh api` call per quiet PR for the head commit's date. A PR with
 * no `createdAt` is `since: null`, an unknown and not an age.
 * @param prs the open pull requests
 * @param required the checks the gate requires, `null` when unknown
 * @param opts the clock
 * @param opts.now the tick's clock, in epoch milliseconds
 */
export function stalledPrFacts(prs: any[], required: string[] | null, { now }: { now: number; }): import("../org-health/overdue-readings.ts").OverdueCandidate[] {
  return prs.map((pr) => {
    const owner = ownerOfPr(pr);
    return { kind: "pr", number: pr.number, reason: stallReasonOf(pr, required, now), owner: owner.source === "ceo" ? null : owner.session,
      since: epochOrNull(pr.createdAt) };
  });
}

/**
 * #3486: WHOM THE CLAIMED ROWS ARE HELD BY, for `overdueFacts`: the claim-stall tick's moves (`decideArgs.claimFacts`; `undefined` is a caller that did not
 * ask, so the rows are named `claimed`/`held` only) and, only when some row is in question for the idle shapes, herdr's listing.
 * @param input the open rows and the claim facts
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.claimFacts the claim-stall tick's facts, `undefined` when the caller does not ask
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.readHolderAgents reads the herdr listing
 */
function holdersForClock({ openRowsRead, claimFacts, now, readHolderAgents }: {
        openRowsRead: any[] | null; claimFacts: import("./claim-stall-tick.ts").ClaimFactsOfTick | null | undefined; now: number;
        readHolderAgents: typeof readAgents;
    }): Holders | undefined {
  if (claimFacts === undefined) return undefined;
  const moves = claimFacts?.moves ?? null;
  return { moves, now, agents: openRowsRead !== null && needsHolderAgents(openRowsRead, moves, now) ? readHolderAgents() : null };
}

/**
 * Whether the herdr listing is NEEDED: some claimed row is in question for the idle shapes. A quiet org, and a tick whose claims are all moving or own a
 * pull request, makes no herdr call (`work-gate.ts` pays for a read only when a condition derived from rows in hand asks for it).
 * @param openRows the open rows, whose claimed rows may need the herdr listing
 * @param moves the claim-stall tick's moves, `null` when it evaluated none
 * @param now the tick's clock, in epoch milliseconds
 */
export function needsHolderAgents(openRows: any[], moves: Map<number, ClaimMoves> | null, now: number) {
  return openRows.some((row) => labelsOf(row).includes(CLAIM_LABEL) && untouchedMoves(row.number, { moves, agents: null, now }) !== null);
}

/**
 * #2996: EVERY WAIT THE OPEN ROWS AND PULL REQUESTS DECLARE, RE-READ AGAINST WHAT THEY WAIT FOR: the facts, the waits that stand although
 * their condition is true, the ones that name no reason, and the count that say `manual`. `null` when either list was refused.
 * #4005: THE RELEASE FACTS a wait names (a dist-tag, a tag) ARE READ HERE TOO, once each, and `umbrella` is the `ready` rows held by an edge onto a multi-done-when row that
 * names no condition. `readers` is the test's seam for the registry and the remote.
 * @param input the reads and the clock
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.run runs a `gh` command
 * @param input.readers the registry and remote seams for release facts
 */
export function waitTickFacts({ prsRead, openRowsRead, now, run = defaultRun, readers = { distTags: registryDistTags, tagExists: (tag) => remoteTagExists(tag, { run, repo: repoNow }) } }: {
        prsRead: any[] | null; openRowsRead: any[] | null; now: number; run?: (args: string[]) => string;
        readers?: import("./held-on-satisfied-orders.ts").ReleaseReaders;
    }) {
  if (prsRead === null || openRowsRead === null) return null;
  const items = [...prsRead.map((pr) => waitItemOf(pr, "pr")), ...openRowsRead.map((row) => waitItemOf(row, "row"))];
  const facts = { ...readWaitFacts({ items, open: [...prsRead, ...openRowsRead], run }), releases: readReleaseFacts({ items, readers }) };
  return { facts, stale: staleWaits({ items, facts, now }), bare: bareWaits({ items, now }), manual: manualWaits({ items, now }), umbrella: umbrellaEdges({ items }) };
}

/**
 * WHAT THE WAITS' CONDITIONS REFER TO. An item in the open lists the tick already holds is read from them (open, with its labels); any other is
 * one `gh api` call, up to `MAX_WAIT_READS`. A reference neither held nor read is left OUT of the facts, which `conditionHolds` calls unknown.
 * @param input the wait items, the open lists and the runner
 * @param input.items the wait items to read the conditions of
 * @param input.open the open pull requests and rows the tick holds
 * @param input.run runs a `gh` command
 * @param input.limit the most references read with one `gh api` call each
 */
export function readWaitFacts({ items, open, run, limit = MAX_WAIT_READS }: { items: import("../wait-condition.ts").WaitItem[]; open: any[]; run: (args: string[]) => string; limit?: number; }): import("../wait-condition.ts").WaitFacts {
  return readRefFacts({ refs: referencesOf(items), open, run, limit });
}

/**
 * THE SETTER'S ORDER, one per stale wait (capped like every row order): the item, the condition that is now true, and the exact fields to
 * remove. IT IS THE `org-health` CAUSE, addressed to the setter and not to `ceo`: a cause of its own would be declared in
 * `cause-declaration.ts`, outside #2996's Region, and the profile (judgment, high) is the right one for an order to look and remove.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * chairman, 2026-10-02: a freeze ended at 06:50Z and the waits it caused stood four hours.
 * @param stale the stale waits to order, one each
 */
export function staleWaitOrders(stale: import("../wait-condition.ts").StaleWait[]) {
  return stale.slice(0, MAX_ROW_ORDERS_PER_TICK).map(({ item, wait, setter, remove }) => {
    const discriminator = `${subjectRef(item.repoKey, item.number)}:${wait.key}`;
    return { session: setter, cause: "org-health", subject: `stale-wait-${subjectRef(item.repoKey, item.number)}`, discriminator,
      prompt: `A WAIT YOU SET HAS OUTLIVED ITS REASON. ${subjectMention(item)} declares \`Waiting-for: ${wait.text}\` and that condition is now TRUE, `
        + `so nothing is being waited for -- and the wait still stands. REMOVE: ${remove.join("; ")}. A wait whose reason is gone is a stall, not `
        + "proof of health. If the wait should stand for "
        + "a different reason, say so by writing the new `Waiting-for:` condition on it. Unanswered, `ceo` is told after 30 minutes.",
      causeKey: `${setter}/org-health/stale-wait-order@${discriminator}` };
  });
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
 * EVERY REPOSITORY THE ORG RELEASES (agent-org#887): the project's own, then each `dora` repository the declaration lists, each once. Every one of them calls `release-per-merge.yml` from its
 * `release.yml` (measured 2026-10-12: the eight `dora` entries do, and `a11ign/.github`, which is no entry, has no `release.yml`). A declaration that will not parse leaves the project's own, which is
 * what was read before: a stated narrowing, and the declaration's own refusal is said by the reads that need it.
 */
export function releaseRepositories(): string[] {
  try {
    return [...new Set([repoNow(), ...homeProjectDeclaration().dora.map(({ repo }) => repo)])];
  } catch {
    return [repoNow()];
  }
}

/**
 * The gate's own B4 / branch shelving list, `number -> reason`: what `partitionUnclaimed` withholds from the ready rows this tick. Read once per tick and shared by the idle reading (#3943) and the circle reading (#4401).
 * The list is read once per tick, because `partitionUnclaimed` reads each ready row's Region from the tree.
 * @param input the ready rows, pull requests, row branches and open rows
 * @param input.readyRows the Ready rows
 * @param input.prFiles the files each pull request changes
 * @param input.rowBranches the branch of each row
 * @param input.openRows the open rows
 */
function shelvingListOf({ readyRows, prFiles, rowBranches, openRows }: { readyRows: any[]; prFiles: any[]; rowBranches: any; openRows: any; }): Map<number, string> {
  return new Map(partitionUnclaimed(readyRows, prFiles, { rowBranches, openRows }).blocked.map((b) => [b.number, b.reason]));
}

/**
 * #3943: THE IDLE READING over the rows and the gate's own offer, both already in hand. A tick whose pull-request or Ready read was refused cannot say which
 * rows the gate shelves, so it says UNREAD (`shelved` is `null`): every ready row would otherwise read as `READY_UNOFFERED`, a false defect.
 * @param input the open rows, pull requests, ready rows, shelving list and clock
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.readyRead the Ready rows, `null` when refused
 * @param input.shelved the gate's shelving list, `null` when it could not be read
 * @param input.now the tick's clock, in epoch milliseconds
 */
function idleFact({ openRowsRead, prsRead, readyRead, shelved, now }: { openRowsRead: any[] | null; prsRead: any[] | null; readyRead: any[] | null; shelved: Map<number, string> | null; now: number; }) {
  if (openRowsRead === null) return idleWithOpenRowsReading({ now, engineers: null, openRows: null });
  if (prsRead === null || readyRead === null || shelved === null) return { kind: "unread" as const, why: "the gate's own offer could not be read, so which ready rows it withholds is not known" };
  return idleWithOpenRowsReading({ now, engineers: engineerSeats(openRowsRead), openRows: openRowsRead, shelved });
}

/**
 * #3943: THE ENGINEER SEATS: the standing roles `sessions.json` marks `engineer` and every spawned `worker-<n>` a row names (a spawned seat exists only while it
 * holds one, so the rows are where it is read from). `null` is a roster that could not be read, which is unknown and never "no engineer".
 * @param openRows the open rows, whose spawned seats are named
 * @param path the roster file, by default the `sessions.json` of the role briefs
 */
export function engineerSeats(openRows: any[], path: string = roleBriefPath("sessions.json").absolute): string[] | null {
  try {
    const { live } = JSON.parse(readFileSync(path, "utf8"));
    const standing = live.filter((s: any) => s.role === "engineer" && s.family === undefined).map((s: any) => s.name);
    const spawned = openRows.flatMap((row) => labelsOf(row).filter((label) => label.startsWith(SESSION_PREFIX)).map((label) => label.slice(SESSION_PREFIX.length)))
      .filter((name) => familyNumber(name) !== null);
    return [...new Set([...standing, ...spawned])];
  } catch {
    return null;
  }
}

/**
 * #4401: THE CIRCLE READING over the same shelving list, the open pull requests of every declared repository (`keyedPrsRead` is the others', tagged `repo`) and the open rows. `null` is a refused read of any of them: unknown, never clear.
 * A keyed pull request carries no check rollup here, so it is read as red only if it is held or parked too.
 * @param input the open rows, pull requests and shelving list
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.keyedPrsRead the open pull requests of the other declared repositories
 * @param input.shelved the gate's shelving list, `null` when unknown
 */
function shelvedCircleFact({ openRowsRead, prsRead, keyedPrsRead, shelved }: { openRowsRead: any[] | null; prsRead: any[] | null; keyedPrsRead: any[]; shelved: Map<number, string> | null; }) {
  if (openRowsRead === null || prsRead === null || shelved === null) return null;
  return shelvedCircles({ shelved, prs: [...prsRead, ...keyedPrsRead], rows: openRowsRead });
}

/**
 * #4231: WHAT AN IDLE REASON IS CALLED IN THE MILESTONE ALARM, and who owes the row's next move when the reason alone says. A `lane:<owner>` label outranks both (`ceo`'s epic is `ceo`'s),
 * and an answer owed names its session. Every reason this table lacks is printed as `IDLE_REASONS` spells it, and owed by `product-manager`, the first reader for rows.
 */
const CLOCK_STATE: Readonly<Record<string, string>> = Object.freeze({ [IDLE_REASONS.READY_UNOFFERED]: "ready, unclaimed", [IDLE_REASONS.SHELVED]: "ready, shelved by the gate" });
const CLOCK_OWES: Readonly<Record<string, (suffix: string) => string>> = Object.freeze({
  [IDLE_REASONS.BLOCKED_BY]: (suffix) => `the owner of ${suffix}, the blocking row`,
  [IDLE_REASONS.ANSWER_OWED]: (suffix) => suffix,
  [IDLE_REASONS.WAITING_FOR]: () => "the session that set the wait",
});

/**
 * #4378: WHETHER THE PROJECT HAS SAID WHICH OF ITS REPOSITORIES REACH AN ADOPTER. The primary-milestone rule below is dormant until a `dora` entry names `adopterFacing` (either value): a project that has
 * declared nothing is read exactly as before, because without the key #3820's `rowKind` is the only fact and it calls a docs-only Region org, which would take a real row out of the count.
 * @param declaration the project's declaration, with its `dora` entries
 * @param declaration.dora the repositories the project releases, with their paths
 */
export const adopterFacingDeclared = (declaration: { dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; }): boolean => declaration.dora.some((entry) => entry.adopterFacing !== undefined);

/**
 * #4231: THE PRIMARY MILESTONE'S CLOCK FACT, from the open rows and pull requests the tick already read. THE MILESTONE IS DATA: the one whose description carries the `Primary: yes` line, found through
 * the `milestone` field of the open-row read, so a milestone with no open row is not seen here and reads as "no open row belongs to a primary milestone". A refused open-row read is `null` (unknown),
 * a refused pull-request list is `prsClose: null`. A pull request counts for the rows it DECLARES it closes (`Closes #n`, the merge-blocking field, read by the one reader the claim uses), in the
 * repository whose rows they are: the keyed code repositories' pull requests count too, since a row of this tracker is built in `agent-org`.
 * It carries no `endedAt`: `orgHealthReadings` fills it from the last merge the tick read (`lastMergedAt`), which is ONE PROXY FOR TWO EVENTS and not the milestone's own: it is later than the
 * milestone's last claim or pull request ending whenever anything else merged since, so it errs SILENT, never loud. It stays out of this call so the tick's merge read keeps ONE caller (#4047).
 * #4378: ONLY ADOPTER-FACING ROWS ARE COUNTED when `declaration` says which repositories are (`countedClockRows`); omitted, or declaring none, every open row of the milestone is counted as before.
 * @param input the open rows and pull requests the tick read, and the clock
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.keyedPrsRead the open pull requests of the other declared repositories
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.declaration the project's declaration, `undefined` when the clock does not ask
 */
export function milestoneClockFact({ openRowsRead, prsRead, keyedPrsRead = [], now, declaration }: { openRowsRead: any[] | null; prsRead: any[] | null; keyedPrsRead?: any[]; now: number; declaration?: Parameters<typeof adopterRowKind>[1]; }): Omit<import("../org-health/fleet-build-readings.ts").MilestoneClockFact, "endedAt"> | null {
  if (openRowsRead === null) return null;
  const marked = new Map(openRowsRead.map((row) => row.milestone).filter((m) => m && PRIMARY_MILESTONE_LINE.test(String(m.description ?? ""))).map((m) => [Number(m.number), String(m.title ?? "")]));
  const primaries = [...marked].map(([number, title]) => ({ number, title }));
  const rows = primaries.length === 1 ? openRowsRead.filter((row) => Number(row.milestone?.number) === primaries[0].number).flatMap((row) => countedClockRows(row, now, declaration)) : [];
  const closing = (pr: any) => declaredClosedRows(pr.body, { prRepo: pr.repo ?? repoNow() });
  return { primaries, rows, prsClose: prsRead === null ? null : [...prsRead, ...keyedPrsRead].flatMap(closing) };
}

/**
 * #4378: IS THIS ROW ADOPTER-FACING -- #3820's `rowKind`, said back as `adopter` or `org` with the entry that made it org. `unreadable` is
 * `rowKind`'s own word for a Region it found no entries in: such a row is `org` here and the CALLER decides what that means (`row-file` refuses it, the clock counts it unknown). WHICH repositories are
 * adopter-facing is decided in ONE place, `productRegionsOf`, which the #3820 product share reads too (#4399), so the two cannot disagree.
 * a11ign/a11ign#4084: ONE entry under an `adopterDocs` prefix of an adopter-facing repository makes the row `adopter` as well. The prefixes go through the SAME `productRegionsOf` (as that repository's
 * paths), so a repository the share leaves out (the tool's, one declared `adopterFacing: false`) contributes none here either. THIS IS THE ONLY READER OF `adopterDocs`: the releasable-change
 * decision and the share (`productRegionsOf` over `releasablePaths`) never see it, by `ceo`'s ruling.
 * @param entries what `declaredRegionFiles` read
 * @param declaration the project's declaration: its code and `dora` entries
 * @param declaration.code the code repositories the project declares, each with its key
 * @param declaration.dora the repositories the project releases, with their paths
 */
export function adopterRowKind(entries: string[] | null, declaration: { code: { key: string; repo: string; }[]; dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; adopterDocs?: string[]; }[]; }): { kind: "adopter" | "org"; unreadable: boolean; because: string | null; } {
  const { kind, unreadable } = rowKind(entries, productRegionsOf(declaration));
  if (kind === "product") return { kind: "adopter", unreadable, because: null };
  if (unreadable) return { kind: "org", unreadable, because: "its Region names no path, so it cannot be read as adopter-facing" };
  const docs = productRegionsOf({ code: declaration.code, dora: declaration.dora.map((entry) => ({ ...entry, releasablePaths: entry.adopterDocs ?? [] })) });
  if (rowKind(entries, docs).kind === "product") return { kind: "adopter", unreadable, because: null };
  const reasons = (entries ?? []).map((entry) => orgEntryReason(entry, declaration));
  return { kind: "org", unreadable, because: reasons.find((reason) => reason.includes("adopterFacing: false")) ?? reasons[0] };
}

/**
 * #4378: WHY A REGION ENTRY IS NOT ADOPTER-FACING, in the words a filer can act on: the entry, and either the `adopterFacing: false` repository it lies under, the tool itself, or the plain absence of
 * a releasable path. The `adopterFacing: false` reading wins over the others because it is the one #3820's `rowKind` alone would have called product.
 * @param entry the Region entry
 * @param declaration the project's declaration: its code and `dora` entries
 * @param declaration.code the code repositories the project declares, each with its key
 * @param declaration.dora the repositories the project releases, with their paths
 */
function orgEntryReason(entry: string, declaration: { code: { key: string; repo: string; }[]; dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; }): string {
  const { key, path } = splitRegionEntry(entry);
  const repo = declaration.code.find((code) => code.key === key)?.repo;
  const dora = declaration.dora.find((candidate) => candidate.repo === repo);
  if (dora?.adopterFacing === false && dora.releasablePaths.some((releasable) => regionCovers(releasable, path))) {
    return `\`${entry}\` lies under a releasable path of ${repo}, which is declared \`adopterFacing: false\` in the project declaration`;
  }
  if (repo === toolRepoIn(declaration.code)) return `\`${entry}\` is in ${repo}, the tool itself, which is released but is not what the project ships`;
  return `\`${entry}\` lies under no releasable path of an adopter-facing repository`;
}

/**
 * #4378: ONE OPEN ROW OF THE PRIMARY MILESTONE AS THE CLOCK COUNTS IT -- `[]` for a row that reads as org (it neither holds the alarm quiet nor makes it fire), the row for an adopter-facing one, and for a row
 * whose Region cannot be read a row with NO creation time, which is how `milestoneClockReading` already says unknown: it is never counted as product. An `epic` is the milestone's own container and carries no Region, so
 * it is not classified. Dormant (`declaration` omitted, or no `adopterFacing` declared) it is the row as before.
 * @param row the open row
 * @param now the tick's clock, in epoch milliseconds
 * @param declaration the project's declaration, `undefined` when the clock does not ask
 */
function countedClockRows(row: any, now: number, declaration: Parameters<typeof adopterRowKind>[1] | undefined): import("../org-health/fleet-build-readings.ts").ClockRow[] {
  const counted = clockRowOf(row, now);
  if (declaration === undefined || !adopterFacingDeclared(declaration) || counted.epic) return [counted];
  const { kind, unreadable } = adopterRowKind(declaredRegionFiles(String(row.body ?? "")), declaration);
  if (kind === "adopter") return [counted];
  return unreadable ? [{ ...counted, createdAt: null, state: "Region unreadable, so not known to be adopter-facing" }] : [];
}

/**
 * #4231: ONE OPEN ROW OF THE PRIMARY MILESTONE AS THE CLOCK READS IT. Claimed is `session:*` OR a bare `in-progress`: an unnamed holder is not proof of an idle milestone (`idle-with-open-rows` reads
 * it the same way). The state is `idleWithOpenRowsReading`'s own, asked of this one row with no engineer roster: a row's reason for not being built is decided once, there.
 * The epic flag is for the naming (`milestoneClockReading` skips epics), not for the state.
 * @param row the open row
 * @param now the tick's clock, in epoch milliseconds
 */
function clockRowOf(row: any, now: number): import("../org-health/fleet-build-readings.ts").ClockRow {
  return { ...clockRowState(row, now), epic: labelsOf(row).includes("epic") };
}

function clockRowState(row: any, now: number): Omit<import("../org-health/fleet-build-readings.ts").ClockRow, "epic"> {
  const labels = labelsOf(row);
  const createdAt = epochOrNull(row.createdAt);
  const claimed = labels.some((label) => label.startsWith(SESSION_PREFIX)) || labels.includes(CLAIM_LABEL);
  if (claimed) return { number: row.number, createdAt, claimed, state: "claimed", owes: "its claimant" };
  const idle = idleWithOpenRowsReading({ now, engineers: [], openRows: [row] });
  const lane = labels.filter((label) => label.startsWith(LANE_PREFIX)).map((label) => label.slice(LANE_PREFIX.length)).find((owner) => owner !== "any");
  const finding = idle?.kind === "idle" ? idle.findings[0] : undefined;
  if (finding === undefined) {
    const date = notBeforeDate(row.body);
    return { number: row.number, createdAt, claimed, state: date === null ? "date-held" : `date-held until ${date}`, owes: lane ?? "product-manager, who decides whether another row can start meanwhile" };
  }
  const suffix = finding.reason.slice(finding.kind.length);
  const state = `${CLOCK_STATE[finding.kind] ?? finding.kind.toLowerCase().replace(/_/g, " ")}${CLOCK_STATE[finding.kind] === undefined ? suffix : ""}`;
  return { number: row.number, createdAt, claimed, state, owes: lane ?? CLOCK_OWES[finding.kind]?.(suffix.trim()) ?? "product-manager" };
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
const toolAgreementFact = (read: ReturnType<typeof import("../org-health/board-truth-and-access-readings.ts").readToolAgreement>): { toolAgreement?: { now: number; result: any; } | null; } => (read === undefined ? {} : { toolAgreement: read });

/**
 * THE FACT, OR NOTHING: `undefined` is a caller that does not ask (silent, the key left out), and `null` a refused read, which the signal says is unknown.
 * @param key the fact's key
 * @param read the read's value, `undefined` when the caller does not ask
 */
const factOrNothing = <K extends string, T>(key: K, read: T | undefined): Partial<Record<K, T>> =>
  (read === undefined ? {} : ({ [key]: read } as Record<K, T>));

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

/**
 * #3364: THE WAIT READ AFTER THE GATE HAS LIFTED WHAT IT CAN, so the readings and the orders see only the stale waits a session still owes. `null` stays `null`.
 * @param waits the wait read, `null` when refused
 * @param opts the clock and the release seam
 * @param opts.now the tick's clock, in epoch milliseconds
 * @param opts.release releases a hold, `releaseHoldViaModule` by default
 */
function liftedWaits(waits: ReturnType<typeof waitTickFacts>, { now, release }: { now: number; release?: typeof releaseHoldViaModule; }) {
  return waits === null ? null : { ...waits, stale: liftResolvedHolds(waits.stale, { now, release }) };
}

/**
 * #3364: RELEASE ONE SESSION'S HOLD THROUGH THE MODULE THAT OWNS IT, `pr-hold.ts --release`, which removes the label AND re-arms a pull request that carried
 * `rearm-on-release` (a bare label removal leaves it unarmed: "Lifting a hold does not arm"). A child process rather than an import, because the module is a
 * CLI whose `main` runs on load. Exit `0` is DONE; `2` (released but the re-arm could not be proven) is NOT done, so the order still goes to a session.
 * #3479: `repoKey` AIMS IT at the pull request's repository, and the first repository's call is exactly what it was (no flag).
 * agent-org#1145: the child's `gh` writes are not seen by the read memo (`defaultRun` forgets only the writes it makes itself), so a read of this pull request
 * after the release is asked again. The memo is forgotten whether the release exited `0` or not: a `2` or a crash may still have written the label.
 * @param number the pull request's number
 * @param session the session whose hold is released
 * @param repoKey the pull request's repository key, when it is not the primary's
 * @returns whether the release reported done
 */
export function releaseHoldViaModule(number: number, session: string, repoKey?: string): boolean {
  const aim = repoKey ? [`--repo-key=${repoKey}`] : [];
  const result = spawnSync(process.execPath, [PR_HOLD_ENTRY, String(number), `--session=${session}`, "--release", ...aim], { encoding: "utf8" });
  forgetReads();
  if (result.status !== 0) process.stderr.write(`COULD NOT lift hold:${session} on pr-${subjectRef(repoKey, number)} (exit ${result.status}): ${String(result.stderr).trim()}\n`);
  return result.status === 0;
}

/**
 * #3364: THE GATE LIFTS A HOLD WHOSE `Waiting-for: merged|closed` IS TRUE, instead of ordering a session to remove one label. Returns the stale waits that STILL
 * need a session: those `liftableHolds` leaves, and those whose release failed (so a failure falls back to today's order, as `performActions` does for a
 * refused `gh pr ready`, and says so on stderr). A lifted hold carries no label, so the next tick finds no stale wait for it.
 * #3479: a pull request of a repository the project declares is lifted too, released WITH its key; `declared` is the test's seam for which keys those are.
 * @param stale the stale waits
 * @param opts the clock and the seams
 * @param opts.now the tick's clock, in epoch milliseconds
 * @param opts.release releases one session's hold
 * @param opts.log writes a line for each lift
 * @param opts.declared the repository keys the project declares
 */
export function liftResolvedHolds(stale: import("../wait-condition.ts").StaleWait[], { now, release = releaseHoldViaModule, log = (line) => process.stderr.write(line), declared = declaredRepoKeys() }: { now: number; release?: typeof releaseHoldViaModule; log?: (line: string) => void; declared?: ReadonlySet<string>; }): import("../wait-condition.ts").StaleWait[] {
  return applyHoldLifts(liftableWaits(stale, now, declared), { release, log });
}

/**
 * agent-org#1209 (effect step): RELEASE THE HOLDS `liftableWaits` NAMED, each through `release`, and log the lifts that held. Returns the stale waits that STILL
 * need a session, which is what `liftResolvedHolds` always returned: the ones `liftableWaits` left, and the lifts whose release failed.
 * @param input the lifts to make and the waits that remain
 * @param input.lifts the holds `liftableWaits` named
 * @param input.remaining the stale waits that still need a session
 * @param opts the release and log seams
 * @param opts.release releases one session's hold
 * @param opts.log writes a line for each lift that held
 */
export function applyHoldLifts({ lifts, remaining }: { lifts: import("../wait-condition.ts").HoldLift[]; remaining: import("../wait-condition.ts").StaleWait[]; }, { release = releaseHoldViaModule, log = (line) => process.stderr.write(line) }: { release?: typeof releaseHoldViaModule; log?: (line: string) => void; } = {}): import("../wait-condition.ts").StaleWait[] {
  const failed = lifts.filter(({ item, holders }) => !holders.map((session) => release(item.number, session, item.repoKey)).every(Boolean));
  for (const { item, holders } of lifts.filter((lift) => !failed.includes(lift))) log(`DID lift-hold pr-${subjectRef(item.repoKey, item.number)} (${holders.join(", ")}) -- its Waiting-for is true; no session woken\n`);
  return [...remaining, ...failed.flatMap((failedLift) => failedLift.stale)];
}

/**
 * agent-org#1209 (read step): WHICH STALE WAITS THE GATE MAY LIFT, from the wait read alone. Nothing is released here, so a rehearsal that reads tells nothing
 * to the pull requests; `applyHoldLifts` is the step that releases what this names.
 * @param stale the stale waits
 * @param now the tick's clock, in epoch milliseconds
 * @param declared the repository keys the project declares
 */
export function liftableWaits(stale: import("../wait-condition.ts").StaleWait[], now: number, declared: ReadonlySet<string> = declaredRepoKeys()): { lifts: import("../wait-condition.ts").HoldLift[]; remaining: import("../wait-condition.ts").StaleWait[]; } {
  return liftableHolds(stale, now, declared);
}

/**
 * WHAT THE TICK'S WAIT READ SAYS TO THE REST OF IT: whether a hold still excuses (`undefined` when the read was refused, which leaves the label's own excuse
 * as it was) and the waits that stand although their condition is true.
 * @param waits the wait read, `null` when refused
 * @param now the tick's clock, in epoch milliseconds
 */
function waitStanding(waits: ReturnType<typeof waitTickFacts>, now: number) {
  if (waits === null) return { holdStands: undefined, stale: [] };
  return { holdStands: (pr: any) => holdExcused(pr, { facts: waits.facts, now }), stale: waits.stale };
}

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
function workThatCouldLand({ prs, required, readyRows, prFiles, rowBranches, openRows }: any, { holdStands, stale }: { holdStands?: (pr: any) => boolean; stale: import("../wait-condition.ts").StaleWait[]; }): { greenPrs: number; claimableRows: number; } {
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
