import { join } from "node:path";
import { brokenChecks, redChecks as redChecksOf, isBrokenRed, isHeldRed, holdsOn } from "../red-pr.ts";
import { attempt } from "../lib/attempt.ts";
import { gatherChanges, readLedger as readHandFixLedger } from "../hand-fix-ledger.ts";
import { FAILURE_LEDGER_FILE } from "../failure-ledger.ts";
import { incidentSummary, type IdleClaimIncident } from "../claims/idle-claim-incident.ts";
import type { Agent } from "../claims/idle-claimant.ts";
import { safetyCheckDenialSummary, type SafetyCheckDenialReading } from "../safety-check-denial-incident.ts";
import { CLOSED_ON_MERGE_NOT_OUTCOME, inertOptionSummary, type InertOptionReading } from "../inert-option-incident.ts";
import { mergedRowOpenSummary, type MergedRowOpenIncident } from "../merged-row-open-incident.ts";
import { readAgents } from "../herdr-agents.ts";
import { rows } from "../plugins/rows.ts";
import { correctionsPerDay } from "../found-by-chairman.ts";
import { BLOCKING_FILE, deadlockSummary, type DeadlockSummary, parseRecord as parseBlockingRecord, topBlocker, type TopBlocker } from "../blocking-impact.ts";
import { readDora, doraNumbers } from "../dora.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { unwaitedStockRows, ghTrackerReader } from "../unwaited-stock-rows.ts";
import { untieredReadyRows, ghReadyReader } from "../untiered-ready-rows.ts";
import type { UnderspecifiedReading } from "../spec-lint.ts";
import { IDLE_OFFER, JOURNAL_LINE, MS_PER_MINUTE, RELEASE, TICK_MINUTES, TICK_START, WINDOW_MS, attemptDora, freshRetroReads, ghJson, median, mergedStats, pauseOf, readAccountLimitLog, readClosedSharedRows, readDeclaredDora, readIdleClaimedHours, readIdleClaims, readInertOptions, readJournal, readMerged, readMergedRowOpen, readSafetyCheckDenials, readText, readTurns, readUnderspecified, recordedRefs, type IdleClaimedHours, type PausedInterval, type RetroReads, utcDate } from "./retro-window-and-journal-patterns.ts";
import { READINGS_FILE, previousReading, readReadings, type Readings } from "./readings-file.ts";
export { PAUSED_SHARE, READINGS_FILE, parseReadings, previousReading, readReadings, verdictFor } from "./readings-file.ts";
export type { Readings, Verdict } from "./readings-file.ts";
import { notSameFailureClosures, sharedFailureWakes, type SharedFailures } from "./shared-failure-reading.ts";
export { SHARED_FAILURE_HELD_KIND, SHARED_FAILURE_NOT_SAME_KIND, notSameFailureClosures, sharedFailureEvents, sharedFailureWakes } from "./shared-failure-reading.ts";
export type { NotSameFailureClosure, SharedFailureWake, SharedFailures } from "./shared-failure-reading.ts";
import { emergencyPriorityOf, parsedFailureLedger, specLintRefusalsOf } from "./failure-ledger-counts.ts";
export { emergencyPriorityLines, specLintRefusedLines } from "./failure-ledger-counts.ts";

/**
 * What a `RELEASED #N (session, reason)` line's reason means for the retro (#4689). Keyed by `ReleaseRequest["why"]` in `claim-stall.ts`,
 * whose union `org-retro-release-reasons.test.ts` parses, so a reason added there without a classification here fails.
 * `voiding` is a claim that stopped moving (the holder went quiet, or its session vanished); the rest are releases that are not stalls:
 * a row finishing (`merged`), a row closed under the holder (`closed`), and a holder who declared a native edge or a date (`blocked`, `wait`).
 */
export const RELEASE_REASON_KINDS: Record<string, "voiding" | "released"> = {
  stalled: "voiding", gone: "voiding", merged: "released", closed: "released", blocked: "released", wait: "released",
};

/** @param n @returns {number | null} whole units, `null` staying `null` */
const wholeOrNull = (n: number | null | undefined): number | null => (n === null || n === undefined ? null : Math.round(n));

/**
 * THE ONE TABLE: every number the report trends, which way is better, and where it comes from. A number is `null` when its source was refused
 * or has nothing to say (no merge, so no median), and `null` is never `0`. `of` takes the report as built before `numbers` is attached.
 * @type {readonly { id: string, label: string, better: "lower" | "higher", of: (report: any) => number | null }[]}
 */
export const NUMBERS: readonly { id: string; label: string; better: "lower" | "higher"; of: (report: any) => number | null; }[] = Object.freeze([
  { id: "prsMerged", label: "PRs merged", better: "higher", of: (r) => r.merged?.count ?? null },
  { id: "medianOpenToMergeMinutes", label: "Median open-to-merge (minutes)", better: "lower", of: (r) => wholeOrNull(r.merged?.medianMinutes) },
  { id: "idleMinutes", label: "Idle minutes while a claimable row existed", better: "lower", of: (r) => r.idle?.idleMinutes ?? null },
  { id: "idleClaimedHours", label: "Worker-hours idle on a claimed row with no declaration", better: "lower", of: (r) => r.idleClaimedHours?.hours ?? null },
  { id: "orgStalledWakes", label: "Stalls (org-stalled wakes)", better: "lower", of: (r) => r.stalls?.orgStalled ?? null },
  { id: "claimStalledWakes", label: "Claim-stalled wakes", better: "lower", of: (r) => r.stalls?.claimStalled ?? null },
  { id: "claimStallVoidings", label: "Claim-stall voidings", better: "lower", of: (r) => r.releases?.voided ?? null },
  { id: "orgHealthOffers", label: "org-health offers", better: "lower",
    of: (r) => (r.stalls ? Object.values((r.stalls.healthBySignal as Record<string, number>)).reduce((sum, n) => sum + n, 0) : null) },
  { id: "redPrs", label: "Red PRs now", better: "lower", of: (r) => r.red?.count ?? null },
  { id: "tokensPerMergedPr", label: "Tokens per merged PR", better: "lower",
    of: (r) => (r.tokens && r.merged && r.merged.count > 0 ? Math.round(r.tokens.total / r.merged.count) : null) },
  { id: "handFixes", label: "Hand fixes (last 14d)", better: "lower", of: (r) => r.handFixes?.count ?? null },
  { id: "unwaitedStockRows", label: "Unwaited stock rows", better: "lower", of: (r) => (r.unwaited?.status === "read" ? r.unwaited.count : null) },
]);

/** @param numbers @returns {string[]} the ids in `numbers` the table gives no direction: a defect, never a default */
export function undeclaredDirections(numbers: Record<string, unknown>): string[] {
  return Object.keys(numbers).filter((id) => !NUMBERS.some((n) => n.id === id));
}

/** @param counts @returns {string} `a x2, b x1`, or `none` */
export function counted(counts: Record<string, number>): string {
  const parts = Object.entries(counts).map(([name, n]) => `${name} x${n}`);
  return parts.length === 0 ? "none" : parts.join(", ");
}

/**
 * EVERY READ `retroClasses` makes, in one call and with no budget: the whole report's inputs. `main` (the manual run) takes this; the gate's tick takes
 * `readRetroClasses`, which is this read cut into ticks.
 * @param where the inputs `retroClasses` takes: the time, the state directory and the read seams
 */
export function readAll(where: Parameters<typeof retroClasses>[0]): Parameters<typeof buildReport>[0] {
  return Object.assign({}, ...retroClasses(where).map((cls) => cls.read())) as Parameters<typeof buildReport>[0];
}

/**
 * Every read the report wants, once. `stateDir` holds the wake ledger. THE HAND-FIX COUNT IS NOT A FILE IN IT: `hand-fix-ledger.ts` derives
 * it from git and gh (#2939), and this line read a path nothing wrote for as long as the report existed (#2954). `readHandFixes` is the seam.
 * THE IDLE-CLAIM READ (#4642) is {@link readIdleClaims}: the gate's own idle memory, the herdr listing (`readAgentListing` is its seam) and the open-PR list already read here.
 * THE ROWS-LEFT-OPEN READ (#4769) is {@link readMergedRowOpen}, through `readOpenRowIncidents`, its seam.
 * THE INERT-OPTION READ (agent-org#839) is {@link readInertOptions}, through `readInertOptionReading`, its seam; the refs the ledger already holds are passed so an incident is surfaced once.
 * THE DORA READ IS THE DECLARATION'S (`dora.ts`): the repositories `.agent-org/project.json` lists, read from the registry and GitHub. `readDoraReport` is its seam.
 * A refused read is a reading that says so (`status: "unknown"`), never a throw and never a 0; a declaration that will not parse is a refused read, like the DORA one.
 * @param where
 * MERGED PRS ARE READ FROM EVERY DECLARED REPOSITORY (`readMerged`, #3593), each named with `-R`; `merged` stays the PRIMARY's list, the definition the count had before.
 * @param where.now the time the report is for, in epoch ms
 * @param where.stateDir `stateDir` holds the wake ledger.
 * @param where.unit the unit whose journal is read
 * @param where.memory the reads already made, so none is made twice
 * @param where.readHandFixes `readHandFixes` is the seam.
 * @param where.readDoraReport `readDoraReport` is its seam.
 * @param where.readUnwaited reads the unwaited stock rows
 * @param where.readUntiered reads the ready rows with no tier
 * @param where.readMergedRepositories reads the merged pull requests of every declared repository
 * @param where.readAgentListing THE IDLE-CLAIM READ (#4642) is {@link readIdleClaims}: the gate's own idle memory, the herdr listing (`readAgentListing` is its seam) and the open-PR list already read here.
 * @param where.readIdleHours reads the idle claimed hours at a time
 * @param where.readOpenRowIncidents THE ROWS-LEFT-OPEN READ (#4769) is {@link readMergedRowOpen}, through `readOpenRowIncidents`, its seam.
 * @param where.readInertOptionReading THE INERT-OPTION READ (agent-org#839) is {@link readInertOptions}, through `readInertOptionReading`, its seam
 * @param where.readDenials reads the safety-check denials since a time
 * @param where.readUnderspecifiedStops reads the underspecified stops at a time
 * @param where.readSharedRows reads the closed shared-failure rows
 * @param where.readOpenPrs reads the open pull requests
 */
export function retroClasses({ now, stateDir, unit = "a11ign-work-tick.service", memory = freshRetroReads(),
  readMergedRepositories = (at) => readMerged({ declaration: homeProjectDeclaration(), since: at - WINDOW_MS }),
  readHandFixes = (at) => readHandFixLedger({ read: gatherChanges(), now: new Date(at) }),
  readUnwaited = (at) => unwaitedStockRows({ reader: ghTrackerReader(homeProjectDeclaration().repo), now: at }),
  readUntiered = () => untieredReadyRows({ trackers: homeProjectDeclaration().tracker.map((tracker) => ghReadyReader(tracker)) }),
  readDoraReport, readAgentListing = () => readAgents(), readIdleHours = (at) => attemptDora(() => readIdleClaimedHours({ now: at, stateDir, memory })), readOpenRowIncidents = (at) => attemptDora(() => readMergedRowOpen({ now: at, memory })),
  readInertOptionReading = (at, recorded) => attemptDora(() => readInertOptions({ now: at, recorded, memory })),
  readDenials = (at) => readSafetyCheckDenials({ since: at - WINDOW_MS }),
  readUnderspecifiedStops = (at) => attemptDora(() => readUnderspecified({ now: at })),
  readSharedRows,
  readOpenPrs = () => ghJson(rows().openPullListArgs(100, "number,labels,statusCheckRollup,reviewDecision")) }: {
        now: number; stateDir: string; unit?: string; memory?: RetroReads; readHandFixes?: (now: number) => ReturnType<typeof readHandFixLedger>;
        readDoraReport?: (now: number) => ReturnType<typeof readDora> | null; readUnwaited?: (now: number) => ReturnType<typeof unwaitedStockRows>; readUntiered?: () => ReturnType<typeof untieredReadyRows>; readMergedRepositories?: (now: number) => ReturnType<typeof readMerged>;
        readAgentListing?: () => Agent[] | null; readIdleHours?: (now: number) => IdleClaimedHours | null; readOpenRowIncidents?: (now: number) => MergedRowOpenIncident[] | null;
        readInertOptionReading?: (now: number, recorded: string[]) => InertOptionReading | null; readDenials?: (now: number) => SafetyCheckDenialReading | null;
        readUnderspecifiedStops?: (now: number) => UnderspecifiedReading | null; readSharedRows?: () => any[] | null; readOpenPrs?: () => any[] | null;
    }) {
  const since = now - WINDOW_MS;
  return [
    { name: "merged lists", read: () => {
      const mergedRepositories = attemptDora(() => readMergedRepositories(now));
      return { merged: mergedRepositories?.[0]?.prs ?? null, mergedRepositories };
    } },
    { name: "open pull requests", read: () => {
      const openPrs = readOpenPrs();
      return { openPrs, idleClaims: readIdleClaims({ now, stateDir, openPrs, agents: readAgentListing() }) };
    } },
    { name: "idle claimed hours", read: () => ({ idleClaimedHours: readIdleHours(now) }) },
    { name: "rows left open", read: () => ({ mergedRowOpen: readOpenRowIncidents(now) }) },
    { name: "inert options", read: () => {
      const failureLedger = readText(`${stateDir}/${FAILURE_LEDGER_FILE}`);
      return { failureLedger, inertOptions: readInertOptionReading(now, recordedRefs(failureLedger, CLOSED_ON_MERGE_NOT_OUTCOME)) };
    } },
    { name: "safety denials", read: () => ({ safetyDenials: readDenials(now) }) },
    { name: "closed shared-failure rows", read: () => ({ closedSharedRows: (readSharedRows ?? readClosedSharedRows)() }) },
    { name: "underspecified stops", read: () => ({ underspecified: readUnderspecifiedStops(now) }) },
    { name: "journal", read: () => ({ journal: readJournal(unit) }) },
    { name: "transcripts", read: () => ({ turns: readTurns(since) }) },
    { name: "state files", read: () => ({
      ledger: readText(`${stateDir}/wake-ledger`),
      blockingRecord: readText(`${stateDir}/${BLOCKING_FILE}`),
      readings: readReadings(join(stateDir, READINGS_FILE)),
      accountLimitLog: readAccountLimitLog(stateDir),
    }) },
    { name: "hand fixes", read: () => ({ handFixes: readHandFixes(now) }) },
    { name: "unwaited", read: () => ({ unwaited: attemptDora(() => readUnwaited(now)) }) },
    { name: "untiered", read: () => ({ untiered: attemptDora(() => readUntiered()) }) },
    { name: "dora", read: () => ({ dora: attemptDora(() => (readDoraReport ?? readDeclaredDora)(now)) }) },
  ];
}

type ReportReads = {
        merged: any[] | null; mergedRepositories?: ReturnType<typeof readMerged> | null; openPrs: any[] | null; journal: string | null; ledger: string | null;
        turns: any[] | null; handFixes: ReturnType<typeof readHandFixLedger> | null; readings?: Readings; dora?: ReturnType<typeof readDora> | null;
        unwaited?: ReturnType<typeof unwaitedStockRows> | null; untiered?: ReturnType<typeof untieredReadyRows> | null; failureLedger?: string | null; blockingRecord?: string | null; idleClaims?: IdleClaimIncident[] | null; idleClaimedHours?: IdleClaimedHours | null; mergedRowOpen?: MergedRowOpenIncident[] | null; inertOptions?: InertOptionReading | null; safetyDenials?: SafetyCheckDenialReading | null;
        underspecified?: UnderspecifiedReading | null; closedSharedRows?: any[] | null; accountLimitLog?: string | null;
    };

/**
 * Every number, each `unknown` when its source was refused. `reads` holds the RAW reads (`null` for a refused one), so what is
 * computed here is pure and a test drives it with a fixture window whose answers are checked by hand.
 * The Claude pause is `null` when it is unknown, and the idle figures are corrected only when it is known.
 * @param reads the raw reads of each source, `null` for one that was refused
 * `blockingRecord` absent or `null` is a record nobody read or that could not be parsed: the top-blocker line says `unknown`, never "nothing was shelved".
 * `failureLedger` absent or `null` is a ledger nobody read or that could not be read (a line that does not parse included): the corrections line and the spec-lint refusals line say `unknown`, never `0`.
 * `unwaited` absent or `null` is a stock-row read nobody made or that was refused: `unknown`, never 0.
 * `untiered` absent or `null` is a ready-row read nobody made or that was refused (a tracker that could not be listed included): `unknown`, never 0.
 * IT IS PRINTED AND NOT YET IN `NUMBERS`: `packaging/org-retro.test.ts` requires a bound for every `NUMBERS` id in `ceo.md`'s retrospective section, which is `ceo`'s to word, so the trend waits for that line.
 * `idleClaims` absent or `null` is a read nobody made or that was refused (no listing, no open-PR list): `unknown`, never 0 (#4642).
 * `idleClaimedHours` absent or `null` is a read nobody made or that was refused (a tracker, a repository's pull requests or the declarations could not be read): `unknown`, never 0 (#4957).
 * `mergedRowOpen` absent or `null` is a read nobody made or that was refused (a tracker or repository could not be listed): `unknown`, never 0 (#4769).
 * `inertOptions` absent or `null` is a read nobody made or that was refused (a repository could not be listed): `unknown`, never 0 (agent-org#839).
 * `safetyDenials` absent or `null` is a read nobody made or that found no transcript root: `unknown`, never 0; transcripts it could not read are counted apart (a11ign#4957).
 * `dora` absent is a read nobody asked for (no block); `dora: null` is one that was REFUSED, which prints `unknown`.
 * `merged` is the PRIMARY repository's list alone, the count's definition before #3593, and `mergedRepositories` is every declared one: absent is a project read
 * the old way (the total IS `merged`), `null` is a declaration that could not be read.
 * @param reads.merged `merged` is the PRIMARY repository's list alone, the count's definition before #3593, and `mergedRepositories` is every declared one: absent is a project read the old way (the total IS `merged`), `null` is a declaration that could not be read.
 * @param reads.mergedRepositories `merged` is the PRIMARY repository's list alone, the count's definition before #3593, and `mergedRepositories` is every declared one: absent is a project read the old way (the total IS `merged`), `null` is a declaration that could not be read.
 * @param reads.openPrs the open pull requests, or null when the list was not read
 * @param reads.journal the tick journal's text, or null when it was not read
 * @param reads.ledger the wake ledger's text, or null when it was not read
 * @param reads.turns the transcript turns, or null when they were not read
 * @param reads.handFixes the hand fixes read from git and gh
 * @param reads.readings the readings file as read
 * @param reads.dora `dora` absent is a read nobody asked for (no block)
 * @param reads.unwaited `unwaited` absent or `null` is a stock-row read nobody made or that was refused: `unknown`, never 0.
 * @param reads.untiered `untiered` absent or `null` is a ready-row read nobody made or that was refused (a tracker that could not be listed included): `unknown`, never 0.
 * @param reads.failureLedger `failureLedger` absent or `null` is a ledger nobody read or that could not be read (a line that does not parse included): the corrections line and the spec-lint refusals line say `unknown`, never `0`.
 * @param reads.blockingRecord `blockingRecord` absent or `null` is a record nobody read or that could not be parsed: the top-blocker line says `unknown`, never "nothing was shelved".
 * @param reads.idleClaims `idleClaims` absent or `null` is a read nobody made or that was refused (no listing, no open-PR list): `unknown`, never 0 (#4642).
 * @param reads.idleClaimedHours `idleClaimedHours` absent or `null` is a read nobody made or that was refused (a tracker, a repository's pull requests or the declarations could not be read): `unknown`, never 0 (#4957).
 * @param reads.mergedRowOpen `mergedRowOpen` absent or `null` is a read nobody made or that was refused (a tracker or repository could not be listed): `unknown`, never 0 (#4769).
 * @param reads.inertOptions `inertOptions` absent or `null` is a read nobody made or that was refused (a repository could not be listed): `unknown`, never 0 (agent-org#839).
 * @param reads.safetyDenials `safetyDenials` absent or `null` is a read nobody made or that found no transcript root: `unknown`, never 0
 * @param reads.underspecified the underspecified stops, or null when they were not read
 * @param reads.closedSharedRows the closed shared-failure rows with their comments, or null when not read
 * @param reads.accountLimitLog the Claude pause log's text, or null when not read
 * @param now the time the report is for, in epoch ms
 */
export function buildReport(reads: ReportReads, now: number) {
  const window = { since: now - WINDOW_MS, until: now };
  const readings = readingsOf(reads, now, window);
  const report = { ...journalFigures({ reads, now, window, readings }), ...stockFigures({ reads, now, window, readings }) };
  return { ...report, numbers: { ...readingNumbers(report), ...doraNumbers(report.dora) }, previous: previousReading(reads.readings, report.date) };
}

function readingsOf(reads: ReportReads, now: number, window: { since: number; until: number; }) {
  return {
    lines: reads.journal === null ? null : journalLines(reads.journal, window),
    pause: pauseOf(reads.accountLimitLog, now),
    closed: reads.closedSharedRows ?? null,
    across: reads.mergedRepositories === undefined ? undefined : mergedAcross(reads.mergedRepositories ?? [], window),
    stock: stockReads(reads),
  };
}

function journalFigures({ reads, now, window, readings }: { reads: ReportReads; now: number; window: { since: number; until: number; }; readings: ReturnType<typeof readingsOf>; }) {
  const { lines, pause, across } = readings;
  return {
    date: utcDate(now), window,
    merged: across === undefined ? mergedStats(reads.merged, window) : across.total, mergedRepositories: across?.byRepository,
    mergedPrimaryOnly: mergedStats(reads.merged, window), idle: lines === null ? null : idleStats(lines, pause?.intervals ?? []),
    pause, releases: lines === null ? null : releaseStats(lines),
    stalls: reads.ledger === null ? null : ledgerStats(ledgerEntries(reads.ledger, window)), red: redPrStats(reads.openPrs, now),
    tokens: tokenStats(reads.turns, window), handFixes: reads.handFixes,
    corrections: correctionsPerDay(parsedFailureLedger(reads.failureLedger), new Date(now)),
  };
}

function stockFigures({ reads, now, window, readings }: { reads: ReportReads; now: number; window: { since: number; until: number; }; readings: ReturnType<typeof readingsOf>; }) {
  const { lines, closed, stock } = readings;
  return {
    unwaited: stock.unwaited, untiered: stock.untiered,
    blocking: topBlockerOf(reads.blockingRecord, now), circularWaits: circularWaitsOf(reads.blockingRecord, now),
    idleClaims: incidentSummary(reads.idleClaims), idleClaimedHours: stock.idleClaimedHours,
    mergedRowOpen: mergedRowOpenSummary(reads.mergedRowOpen), inertOptions: inertOptionSummary(reads.inertOptions),
    safetyDenials: safetyCheckDenialSummary(reads.safetyDenials), sharedFailures: { wakes: lines === null ? null : sharedFailureWakes(lines), notSameFailure: closed === null ? null : notSameFailureClosures(closed, window) } satisfies SharedFailures,
    underspecified: stock.underspecified, specLintRefused: specLintRefusalsOf(parsedFailureLedger(reads.failureLedger), window),
    emergencyPriority: emergencyPriorityOf(parsedFailureLedger(reads.failureLedger), window), dora: reads.dora,
  };
}

/**
 * The stock reads of the report, each `null` when nobody made the read or it was refused: `unknown` in the report, never `none` and never `0`.
 * @param reads the report's raw reads
 */
function stockReads(reads: Parameters<typeof buildReport>[0]) {
  return {
    unwaited: reads.unwaited ?? null,
    untiered: reads.untiered ?? null,
    idleClaimedHours: reads.idleClaimedHours ?? null,
    underspecified: reads.underspecified ?? null,
  };
}

/**
 * @param text the blocking record's text, or null when nobody read it
 * @param now the time the cycles are counted at, in epoch ms
 * @returns `undefined` for a record nobody read or that does not parse (`unknown`), otherwise the cycles the daily pass counts (agent-org#930)
 */
function circularWaitsOf(text: string | null | undefined, now: number): DeadlockSummary | undefined {
  if (text === null || text === undefined) return undefined;
  const summary = attempt(() => deadlockSummary(parseBlockingRecord(text), now));
  return summary.ok ? summary.value : undefined;
}

/**
 * @param text the blocking record's text, or null when nobody read it
 * @param now the time the window ends at, in epoch ms
 * @returns `undefined` for a record nobody read or that does not parse (`unknown`), `null` for one that read and holds nothing shelved in the window
 */
function topBlockerOf(text: string | null | undefined, now: number): TopBlocker | null | undefined {
  if (text === null || text === undefined) return undefined;
  const blocker = attempt(() => topBlocker(parseBlockingRecord(text), now));
  return blocker.ok ? blocker.value : undefined;
}

/** @param report the report before `numbers` is attached @returns {Record<string, number | null>} */
export function readingNumbers(report: object): Record<string, number | null> {
  return Object.fromEntries(NUMBERS.map((n) => [n.id, n.of(report)]));
}

/**
 * The merged count over every repository read, and each one's own. THE TOTAL IS `null` WHEN ANY REPOSITORY'S LIST WAS NOT READ: nine merges and an unreadable
 * repository are not nine, and an empty population is not a total of 0.
 * @param repositories the merged pull requests read from each repository
 * @param window the window the merges must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 */
export function mergedAcross(repositories: ReturnType<typeof readMerged>, window: { since: number; until: number; }) {
  const readAll = repositories.length > 0 && repositories.every((r) => r.prs !== null);
  return {
    total: readAll ? mergedStats(repositories.flatMap((r) => r.prs ?? []), window) : null,
    byRepository: repositories.map(({ repo, prs, limitHit }) => ({ repo, count: mergedStats(prs, window)?.count ?? null, limitHit })),
  };
}

/**
 * The tick journal's lines inside the window, as `{at, message}`. A line that is not in `-o short-iso` shape is dropped, and
 * so is one that falls outside the window.
 * @param text the tick journal's text
 * @param window the window the lines must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 */
export function journalLines(text: string, { since, until }: { since: number; until: number; }): { at: number; message: string; }[] {
  return text.split("\n").flatMap((line) => {
    const match = JOURNAL_LINE.exec(line);
    if (match === null) return [];
    const at = Date.parse(match[1]);
    return at >= since && at <= until ? [{ at, message: match[2] }] : [];
  });
}

/**
 * IDLE MINUTES WHILE A CLAIMABLE ROW EXISTED, and what that means precisely: the ticks in which a `ready-row-unclaimed` offer
 * went `UNDELIVERED` or `DEFERRED` (the gate offered a Ready row, and no engineer was idle and allowed to take it; `DEFERRED` is the
 * wait for a seat that is merely busy, which `wake.ts` stopped counting as a fault in a11ign/a11ign#3266 and which is still idle
 * capacity beside claimable work), each counted as `TICK_MINUTES`. INFERRED FROM THE JOURNAL, NOT MEASURED PER SESSION: it says a claimable row waited through a tick, not how
 * many sessions sat idle in it -- so it is a floor on lost time, and the number to read it against is the day before.
 * A TICK STARTED INSIDE A PAUSE (`paused`, from `pausedIntervals`) is not a tick the org could have filled: the Claude allowance held the work, so
 * it is neither counted in `ticks` nor in `idleMinutes`, and its idle offers are counted apart as `pausedIdleMinutes` (excluded, and said so).
 * @param lines the journal's lines in the window
 * @param paused the Claude pauses, whose ticks are not counted
 */
export function idleStats(lines: { at: number; message: string; }[], paused: PausedInterval[] = []): { ticksWithIdleOffer: number; idleMinutes: number; ticks: number; pausedIdleMinutes: number; } {
  const ticks = tickOffers(lines, paused);
  const open = ticks.filter((tick) => !tick.inPause);
  const idle = open.filter((tick) => tick.offeredIdle).length;
  const pausedIdle = ticks.filter((tick) => tick.inPause && tick.offeredIdle).length;
  return { ticksWithIdleOffer: idle, idleMinutes: idle * TICK_MINUTES, ticks: open.length, pausedIdleMinutes: pausedIdle * TICK_MINUTES };
}

/** Every tick `lines` start, with whether it began inside one of `paused` and whether an idle offer followed it. An offer before the first tick belongs to none. */
function tickOffers(lines: { at: number; message: string; }[], paused: PausedInterval[]): { inPause: boolean; offeredIdle: boolean; }[] {
  const ticks: { inPause: boolean; offeredIdle: boolean; }[] = [];
  for (const { at, message } of lines) {
    if (TICK_START.test(message)) ticks.push({ inPause: paused.some(({ from, to }) => at >= from && at < to), offeredIdle: false });
    else if (IDLE_OFFER.test(message) && ticks.length > 0) ticks[ticks.length - 1].offeredIdle = true;
  }
  return ticks;
}

/**
 * Claims taken back from their holder, by reason, from the journal's `RELEASED #N (session, reason)` lines. Only the reasons
 * {@link RELEASE_REASON_KINDS} calls `voiding` are `voided` (and listed in `byReason`); every other reason except `merged`, which is a row
 * finishing and is not reported, is counted beside them in `otherReleases` so a declared wait does not move the headline number.
 * An unclassified reason is a voiding: a release nobody has explained is worth a reader's attention.
 * Maps, not plain objects: a journal reason is data, and `constructor` or `__proto__` must count as a reason, not as an inherited property.
 * @param lines the journal's lines in the window, each with its time and message
 */
export function releaseStats(lines: { at: number; message: string; }[]): { voided: number; byReason: Record<string, number>; otherReleases: Record<string, number>; } {
  const byReason = new Map<string, number>();
  const otherReleases = new Map<string, number>();
  for (const { message } of lines) {
    const reason = RELEASE.exec(message)?.[3];
    if (reason !== undefined && reason !== "merged") countRelease({ byReason, otherReleases }, reason);
  }
  const voided = [...byReason.values()].reduce((sum, n) => sum + n, 0);
  return { voided, byReason: Object.fromEntries(byReason), otherReleases: Object.fromEntries(otherReleases) };
}

function countRelease({ byReason, otherReleases }: { byReason: Map<string, number>; otherReleases: Map<string, number>; }, reason: string): void {
  const known = Object.hasOwn(RELEASE_REASON_KINDS, reason);
  const into = !known || RELEASE_REASON_KINDS[reason] === "voiding" ? byReason : otherReleases;
  into.set(reason, (into.get(reason) ?? 0) + 1);
}

/**
 * What the wake ledger says was DELIVERED in the window: `<epochMs>\t<causeKey>[\t...]`, with the three marker lines
 * (`RESET`, `ESCALATED`, `VOIDED`) carrying their key second. THE LEDGER'S FORMAT IS `wake.ts`'s, which this leaf cannot
 * import (`wake` imports the gate), so the shape is read here and `org-retro.test.ts` pins it with a fixture.
 * @param text the wake ledger's text
 * @param window the window the entries must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 */
export function ledgerEntries(text: string, { since, until }: { since: number; until: number; }): { at: number; key: string; marker: string | null; }[] {
  const markers = new Set(["RESET", "ESCALATED", "VOIDED"]);
  return text.split("\n").flatMap((line) => {
    const [stamp, first, second] = line.trim().split("\t");
    const at = Number(stamp);
    const isOutsideWindow = !Number.isFinite(at) || first === undefined || at < since || at > until;
    if (isOutsideWindow) return [];
    return [markers.has(first) ? { at, key: second ?? "", marker: first } : { at, key: first, marker: null }];
  });
}

/**
 * Stalls and `org-health` offers, from the ledger: `org-stalled` and `claim-stalled` deliveries, and each `org-health` signal
 * (its causeKey is `ceo/org-health/<signal...>`, so the third segment up to its first `:` names the signal).
 * @param entries the ledger's entries in the window
 */
export function ledgerStats(entries: { at: number; key: string; marker: string | null; }[]): { orgStalled: number; claimStalled: number; healthBySignal: Record<string, number>; } {
  let orgStalled = 0;
  let claimStalled = 0;
  const healthBySignal: Record<string, number> = {};
  for (const { key } of entries.filter((entry) => entry.marker === null)) {
    const [, cause, subject = ""] = key.split("/");
    if (cause === "org-stalled") orgStalled += 1;
    else if (cause === "claim-stalled") claimStalled += 1;
    else if (cause === "org-health") healthBySignal[subject.split(":")[0]] = (healthBySignal[subject.split(":")[0]] ?? 0) + 1;
  }
  return { orgStalled, claimStalled, healthBySignal };
}

/**
 * How long each BROKEN open PR has been red, as of `now`, from the EARLIEST completion among the red checks that make it broken (`red-pr.ts`:
 * a held PR's own two jobs do not). A PR red only because it is held is not counted: it is returned in `held`, with who holds it and for how
 * long, so the hold is reported and never silently dropped.
 * @param openPrs the open pull requests, or null when the list was not read
 * @param now the time the red is measured to, in epoch ms
 */
export function redPrStats(openPrs: { number: number; labels?: any[]; statusCheckRollup?: { name?: string; conclusion?: string; completedAt?: string; }[]; }[] | null, now: number): {
    count: number; medianMinutes: number | null; oldest: { number: number; minutes: number; } | null;
    held: { number: number; holders: string[]; minutes: number | null; }[];
} | null {
  if (openPrs === null) return null;
  const reds = brokenRedsOf(openPrs, now);
  const held = openPrs.filter(isHeldRed).map((pr) => ({ number: pr.number, holders: holdsOn(pr), minutes: minutesRed(redChecksOf(pr), now) }));
  const oldest = reds.reduce((top, red) => (top === null || red.minutes > top.minutes ? red : top), (null as typeof reds[number] | null));
  return { count: reds.length, medianMinutes: median(reds.map((r) => r.minutes)), oldest, held };
}

function brokenRedsOf(openPrs: NonNullable<Parameters<typeof redPrStats>[0]>, now: number): { number: number; minutes: number; }[] {
  const reds: { number: number; minutes: number; }[] = [];
  for (const pr of openPrs.filter(isBrokenRed)) {
    const minutes = minutesRed(brokenChecks(pr), now);
    if (minutes !== null) reds.push({ number: pr.number, minutes });
  }
  return reds;
}

/**
 * @param checks the checks that make a PR red
 * @param now the time the red is measured to, in epoch ms
 * @returns the minutes, or null when no check says when it failed
 */
function minutesRed(checks: { failedAt: number; }[], now: number): number | null {
  const failedAt = checks.map((c) => c.failedAt).filter(Number.isFinite);
  return failedAt.length === 0 ? null : (now - Math.min(...failedAt)) / MS_PER_MINUTE;
}

/**
 * Tokens in the window, from `token-audit.ts`'s reading of the transcripts. `fresh + cacheRead + cacheWrite + output` is every
 * token the model handled; the cache split stays visible in `token-audit` itself, and a figure that dropped `cacheRead` would be
 * wrong by an order of magnitude in the flattering direction.
 * @param turns the transcript turns, or null when they were not read
 * @param window the window the turns must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 */
export function tokenStats(turns: { at: number; fresh: number; cacheRead: number; cacheWrite: number; output: number; thinking: number; }[] | null, { since, until }: { since: number; until: number; }): { turns: number; total: number; } | null {
  if (turns === null) return null;
  const inWindow = turns.filter((t) => t.at >= since && t.at <= until);
  return { turns: inWindow.length, total: inWindow.reduce((sum, t) => sum + t.fresh + t.cacheRead + t.cacheWrite + t.output + t.thinking, 0) };
}

