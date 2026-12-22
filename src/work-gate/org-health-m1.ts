/**
 * Split out of `src/work-gate/org-health.ts` so every part stays within 500 lines (max-lines burndown, module 35 declarations).,Moved: BoardTruthInput, FLEET_CAPTURES_LEDGER, LedgerWorker, MAX_WAIT_READS, MOVE_PAGES, MOVE_PAGE_SIZE, OVERDUE_IDLE_CLAIM_MINUTES, OrgHealthIo, PR_HOLD_ENTRY, adopterRowKind, boardRowsOf, declaredRepoKeys, engineerSeats, epochOrNull, fleetWaitingFacts, isLedgerWorker, mergeRepositories, newestSince, orgEntryReason, readFleetCaptures, readLabelFacts, readMilestoneMoves, readRefFacts, readSweepFact, readWaitFacts, readWaitRef, refFactOf, releaseHoldViaModule, releaseRepositories, reviewGatedFacts, rulingOrdersNow, staleWaitOrders, stalledPrFacts, waitKindsOf, waitTickFacts. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { REPO_CHECKOUT, webhookMode } from "./reads.ts";
import {
  HOUR_MS, MAX_ROW_ORDERS_PER_TICK, scopesOf, labelsOf, REVIEWER_STATE_DIR,
} from "./vocabulary.ts";
import { fleetBatchRows } from "./causes/rows-fleet-batch.ts";
import { defaultRun, repoNow, forgetReads } from "./reads/read-memo-and-exit.ts";
import { openBlockers } from "./causes/rows-amended.ts";
import { rowKind, productRegionsOf } from "./causes/rows-offer.ts";
import { redSinceOf } from "../org-health/overdue-readings.ts";
import { regionCovers, splitRegionEntry } from "../region-paths.ts";
import { CLAIM_LABEL } from "../claim-labels.ts";
import { familyNumber } from "../arm-pr.ts";
import { readAgents } from "../herdr-agents.ts";
import { boardTruthAudit } from "../board-truth-audit.ts";
import { roleBriefPath } from "../project-roles.ts";
import { waitingOn, fleetWaitingOn, todayIso } from "../waiting-condition.ts";
import { NEEDS_CHAIRMAN_LABEL, SESSION_PREFIX } from "../project-vocabulary.ts";
import { FLEET_IDLE_HOURS } from "../org-health/thresholds.ts";
import { type SweepFact } from "../org-health/sweep-readings.ts";
import { declaredClosedRows } from "../row-claim/file-overlap-rule.ts";
import { subjectRef, subjectMention } from "../review-attribution.ts";
import { readRulings, unreadableLine, rulingTick } from "../ruling-record.ts";
import { homeProjectDeclaration, toolRepoIn } from "../project-config.ts";
import {
  readReleaseFacts, registryDistTags, remoteTagExists, umbrellaEdges,
} from "./held-on-satisfied-orders.ts";
import {
  referencesOf, waitItemOf, staleWaits, bareWaits, manualWaits, parseWaits, isItemWait,
} from "../wait-condition.ts";
import { stallReasonOf, ownerOfPr, reviewGateOf } from "./pr-orders/pr-gate-readings.ts";
import { reviewHeadsOf } from "./pr-orders.ts";
import { GRAPHQL_SWEEP_MINUTES, OTHER_SCOPES_MEMORY, readOtherScopesMemory } from "./pacing.ts";
import { stateEntryPath } from "../host-config.ts";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { rows } from "../plugins/rows.ts";

/** Where the fleet watch writes the capture ledger (#2979), under the project checkout: `packages/control/src/fleet-watch.mjs`'s `DEFAULT_CAPTURES_STATE_PATH`. */
export const FLEET_CAPTURES_LEDGER = "runs/fleet-captures-state.json";

type LedgerWorker = { rises: { at: number; by: number }[]; lastRoseAt: number | null };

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

/**
 * The wait kinds a claimed row DECLARES as fields, which `idleClaimantReading` counts: `claim-stall-tick.ts`'s `declaredWaitOf` plus its open `blockedBy`
 * edges, restated because that function is not exported and the file is not this row's Region. `answer:<the holder>` is not the holder's wait.
 * THE TICK'S `now` DECIDES WHETHER A `Not-before:` HOLDS, never the wall clock (`waitingOn` defaults to it), or a clock handed a time reads another day's wait.
 */
export function waitKindsOf(row: any, holder: string | null, now: number): string[] {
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

const PR_HOLD_ENTRY = fileURLToPath(new URL("../pr-hold.ts", import.meta.url));

/** #3479: the keys of the repositories the project declares for code, the first's empty key left out. */
export const declaredRepoKeys = (): Set<string> => new Set(homeProjectDeclaration().code.map((entry) => entry.key).filter((key) => key !== ""));

/**
 * #2997: THE RULINGS THE TICK RE-READS. Cheap first: no unresolved ruling means NO read at all, so a quiet record costs the tick nothing. A ruling's single-reference
 * checks are read through `readRefFacts` (the open lists, then `gh api`), its population checks from the two lists the tick already holds; a refused list is `null`, which
 * a check reads as unknown and never as a pass. The line posted on the ruling's issue is the tick's one write besides the record.
 */
export function rulingOrdersNow({ prsRead, openRowsRead, now }: { prsRead: any[] | null; openRowsRead: any[] | null; now: number; }, { stateDir = REVIEWER_STATE_DIR, run = defaultRun, log = (line) => process.stderr.write(`${line}\n`) }: { stateDir?: string; run?: (args: string[]) => string; log?: (line: string) => void; } = {}) {
  const record = readRulings(stateDir);
  if (record.status === "unreadable") { log(unreadableLine(stateDir)); return []; } // never "no rulings": a record that cannot be read abandons every ruling in it
  const pending = record.rulings.filter((r) => !r.resolved);
  if (pending.length === 0) return [];
  const refs = pending.flatMap((r) => r.checks.flatMap((text) => parseWaits(`Waiting-for: ${text}`)))
    .filter(isItemWait).map((w) => ({ key: w.key, repo: w.repo, number: w.number }));
  const facts = readRefFacts({ refs, open: [...(prsRead ?? []), ...(openRowsRead ?? [])], run });
  const world = { rows: openRowsRead && openRowsRead.map((row) => waitItemOf(row, "row")), prs: prsRead && prsRead.map((pr) => waitItemOf(pr, "pr")), facts };
  return rulingTick({ stateDir, world, now, log, comment: (issue, line) => { rows().commentOnRow({ number: issue, body: line, run }); } });
}

/** `orgHealthNow`'s seams for a test or the gate: each read or write this tick makes, which a caller that does not ask leaves OMITTED or `undefined`. */
export type OrgHealthIo = {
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

/** How many pages of 100 the exact-start read takes before it says it cannot see far enough (#4295). */
const MOVE_PAGES = 3;

const MOVE_PAGE_SIZE = 100;

export type BoardTruthInput = { openRowsRead: any[], claimedComments?: any[] | null, waitFacts: import("../wait-condition.ts").WaitFacts | null, now: number };

/**
 * #4045: THE OPEN ROWS AS THE AUDIT READS THEM: the tick's list has no `state` and no `comments`, and `claimedComments` (`readClaimedRowComments`) holds the comments of the
 * claimed rows only. `liveSessions` is read only when every claimed row has its comments: a claimed row without them would read as "no claim record", so a refused or
 * capped page would call a live claim dead.
 */
export function boardRowsOf(openRowsRead: any[], claimedComments: any[] | null | undefined): { openRows: any[]; commentsComplete: boolean; } {
  const byNumber = new Map((claimedComments ?? []).map((r) => [r.number, r.comments]));
  const openRows = openRowsRead.map((row) => ({ ...row, state: "OPEN", comments: byNumber.get(row.number) ?? [] }));
  const claimed = openRows.filter((row) => row.labels.some((label: { name: string; }) => (label.name ?? label) === CLAIM_LABEL));
  return { openRows, commentsComplete: claimed.every((row) => byNumber.has(row.number)) };
}

/**
 * #4679: WHAT THE GUARD NEEDS OF A ROW, read where the label is written. `readProseFacts` rows carry no state and only the org accounts' comments of the last day, so the row's own state and its
 * NEWEST comment (by anyone) are read here: two REST calls (the issue, then the comments page holding the last one), spending the core pool, for each row that is about to be labelled.
 * `null` is a row that could not be read, which is unknown and never "open with a question".
 */
export function readLabelFacts({ run, repo, number }: { run: (args: string[]) => string; repo: string; number: number; }): { state: string; lastComment: { body: string; createdAt: string; } | null; } | null {
  try {
    return rows().rowStateAndNewestComment({ repo, number, run });
  } catch {
    return null; // no code host to ask is a row that could not be read
  }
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
 * Every repository the tick reads pull requests for (#4047): the project's own, then each keyed code repository the declaration lists.
 * The org's work lands in all of them (a row's code merges in `agent-org`), so its last merge is the latest of them.
 */
export const mergeRepositories = (): string[] => [repoNow(), ...scopesOf([homeProjectDeclaration()]).flatMap((scope) => (scope.key !== "" && scope.code !== null ? [scope.code.repo] : []))];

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

const isLedgerWorker = (worker: any) => Boolean(worker) && Array.isArray(worker.rises)
  && (worker.lastRoseAt === null || Number.isFinite(worker.lastRoseAt))
  && worker.rises.every((rise: any) => Boolean(rise) && Number.isFinite(rise.at) && Number.isFinite(rise.by));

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
 * #3486: EVERY OPEN PR AS A CANDIDATE FOR THE OUTCOME CLOCK, whatever state it is in -- held, drafted, armed, red, conflicted: NOTHING IS FILTERED OUT,
 * which is the point (the classifier's two "not a stall" answers used to drop exactly the PRs whose reason had gone). THE REASON IS `stallReasonOf`'s,
 * the same function that decides who is ordered, and it is only a LABEL on the alarm. The clock starts at the PR's `createdAt` and costs NO read:
 * `pr list` already carries it, where the quiet-time version it replaced asked one `gh api` call per quiet PR for the head commit's date. A PR with
 * no `createdAt` is `since: null`, an unknown and not an age.
 */
export function stalledPrFacts(prs: any[], required: string[] | null, { now }: { now: number; }): import("../org-health/overdue-readings.ts").OverdueCandidate[] {
  return prs.map((pr) => {
    const owner = ownerOfPr(pr);
    return { kind: "pr", number: pr.number, reason: stallReasonOf(pr, required, now), owner: owner.source === "ceo" ? null : owner.session,
      since: epochOrNull(pr.createdAt) };
  });
}

/**
 * #2996: EVERY WAIT THE OPEN ROWS AND PULL REQUESTS DECLARE, RE-READ AGAINST WHAT THEY WAIT FOR: the facts, the waits that stand although
 * their condition is true, the ones that name no reason, and the count that say `manual`. `null` when either list was refused.
 * #4005: THE RELEASE FACTS a wait names (a dist-tag, a tag) ARE READ HERE TOO, once each, and `umbrella` is the `ready` rows held by an edge onto a multi-done-when row that
 * names no condition. `readers` is the test's seam for the registry and the remote.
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
 */
export function readWaitFacts({ items, open, run, limit = MAX_WAIT_READS }: { items: import("../wait-condition.ts").WaitItem[]; open: any[]; run: (args: string[]) => string; limit?: number; }): import("../wait-condition.ts").WaitFacts {
  return readRefFacts({ refs: referencesOf(items), open, run, limit });
}

/**
 * #2997: THE FACTS FOR A LIST OF REFERENCES, whoever named them -- a wait (#2996) or a ruling's check. The lookup is `readWaitFacts`'s own: the open lists first,
 * then one `gh api` call each up to `limit`; a reference neither held nor read is left OUT, which `conditionHolds` calls unknown.
 */
export function readRefFacts({ refs, open, run, limit = MAX_WAIT_READS }: { refs: { key: string; repo: string | null; number: number; }[]; open: any[]; run: (args: string[]) => string; limit?: number; }): import("../wait-condition.ts").WaitFacts {
  const known: Record<string, import("../wait-condition.ts").RefFact> = {};
  // An item of another repository is held under `owner/repo#n`, so `#148` of `agent-org` cannot answer for `#148` of the first repository (#3479).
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

/** ONE REFERENCED ITEM'S STATE, or `null` when it could not be read: NEVER "closed" -- a refused read says nothing about the item. */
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
 */
export function refFactOf(raw: any): import("../wait-condition.ts").RefFact | null {
  const labels = (raw?.labels ?? []).map((label: any) => String(label?.name ?? label));
  const changedAt = epochOrNull(raw?.updated_at);
  if (raw?.state === "open") return { state: "open", labels, resolvedAt: null, changedAt };
  if (raw?.state !== "closed") return null;
  return { state: raw.merged_at ? "merged" : "closed", labels, resolvedAt: epochOrNull(raw.merged_at) ?? epochOrNull(raw.closed_at), changedAt };
}

export const epochOrNull = (iso: unknown): number | null => {
  const at = Date.parse(String(iso ?? ""));
  return Number.isFinite(at) ? at : null;
};

/**
 * THE SETTER'S ORDER, one per stale wait (capped like every row order): the item, the condition that is now true, and the exact fields to
 * remove. IT IS THE `org-health` CAUSE, addressed to the setter and not to `ceo`: a cause of its own would be declared in
 * `cause-declaration.ts`, outside #2996's Region, and the profile (judgment, high) is the right one for an order to look and remove.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * chairman, 2026-10-02: a freeze ended at 06:50Z and the waits it caused stood four hours.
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
 * #3943: THE ENGINEER SEATS: the standing roles `sessions.json` marks `engineer` and every spawned `worker-<n>` a row names (a spawned seat exists only while it
 * holds one, so the rows are where it is read from). `null` is a roster that could not be read, which is unknown and never "no engineer".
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
 * #4378: IS THIS ROW ADOPTER-FACING -- #3820's `rowKind`, said back as `adopter` or `org` with the entry that made it org. `unreadable` is
 * `rowKind`'s own word for a Region it found no entries in: such a row is `org` here and the CALLER decides what that means (`row-file` refuses it, the clock counts it unknown). WHICH repositories are
 * adopter-facing is decided in ONE place, `productRegionsOf`, which the #3820 product share reads too (#4399), so the two cannot disagree.
 * a11ign/a11ign#4084: ONE entry under an `adopterDocs` prefix of an adopter-facing repository makes the row `adopter` as well. The prefixes go through the SAME `productRegionsOf` (as that repository's
 * paths), so a repository the share leaves out (the tool's, one declared `adopterFacing: false`) contributes none here either. THIS IS THE ONLY READER OF `adopterDocs`: the releasable-change
 * decision and the share (`productRegionsOf` over `releasablePaths`) never see it, by `ceo`'s ruling.
 * @param entries what `declaredRegionFiles` read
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
 * #3364: RELEASE ONE SESSION'S HOLD THROUGH THE MODULE THAT OWNS IT, `pr-hold.ts --release`, which removes the label AND re-arms a pull request that carried
 * `rearm-on-release` (a bare label removal leaves it unarmed: "Lifting a hold does not arm"). A child process rather than an import, because the module is a
 * CLI whose `main` runs on load. Exit `0` is DONE; `2` (released but the re-arm could not be proven) is NOT done, so the order still goes to a session.
 * #3479: `repoKey` AIMS IT at the pull request's repository, and the first repository's call is exactly what it was (no flag).
 * agent-org#1145: the child's `gh` writes are not seen by the read memo (`defaultRun` forgets only the writes it makes itself), so a read of this pull request
 * after the release is asked again. The memo is forgotten whether the release exited `0` or not: a `2` or a crash may still have written the label.
 * @returns whether the release reported done
 */
export function releaseHoldViaModule(number: number, session: string, repoKey?: string): boolean {
  const aim = repoKey ? [`--repo-key=${repoKey}`] : [];
  const result = spawnSync(process.execPath, [PR_HOLD_ENTRY, String(number), `--session=${session}`, "--release", ...aim], { encoding: "utf8" });
  forgetReads();
  if (result.status !== 0) process.stderr.write(`COULD NOT lift hold:${session} on pr-${subjectRef(repoKey, number)} (exit ${result.status}): ${String(result.stderr).trim()}\n`);
  return result.status === 0;
}
