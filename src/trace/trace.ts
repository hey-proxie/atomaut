import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { presentFields } from "../lib/received.ts";
import { levelLine } from "../lib/text/level-line.ts";
import { DEFERRAL_LOG_FILE } from "../queue/deferral-log.ts";
import { measure, parseLedger, readInstances, readTranscripts, rowsClosedBy } from "../readings/wakes-per-row.ts";
import { renderAggregate } from "./aggregate/render.ts";
import { aggregate } from "./aggregate/report.ts";
import { claimsOf } from "./aggregate/row-figures.ts";
import { weekStart } from "./aggregate/tallies.ts";
import { storeFreshness } from "./freshness/freshness-program/store-freshness.ts";
import { transcriptRoots } from "./freshness/freshness-program/transcript-roots.ts";
import { freshnessLine } from "./freshness/freshness-reading.ts";
import { countingGh } from "./github-reads/github-events.ts";
import { loadState, saveState, stateFileFor } from "./ingest/ingest-state.ts";
import { ghLedgerFiles, promptLogFiles } from "./ingest/trace-host-files.ts";
import { readMergePaths } from "./ingest/trace-merged-paths.ts";
import { isManagerSpend, mainManagerSpend } from "./reports/manager-spend.ts";
import { buildMap } from "./reports/map.ts";
import { recordPeak, traceMemoryFile } from "./reports/memory-share.ts";
import type { TraceJob } from "./reports/memory-share.types.ts";
import { ofAggregate, ofMap, readRowStore, readSourcesStore } from "./reports/report-reading.ts";
import { wakeCache } from "./reports/wake-cache.ts";
import { renderWakeCache } from "./reports/wake-cache/render.ts";
import { ingestGhCalls } from "./shell-commands/gh-calls.ts";
import { compactStore, duplicateIds, openTraceIndex, outcomeSplit } from "./store.ts";
import { costEvents, wakeCacheEvents, wakeOutcomeEvents } from "./store/report-queries.ts";
import { costBy } from "./store/spend/cost-report.ts";
import { repriceEvents } from "./store/spend/reprice.ts";
import { storedFormOf } from "./store/stored-form.ts";

export { PROMPT_LOG_FILES } from "./ingest/trace-host-files.ts";
export { parseMergePaths, readMergePaths } from "./ingest/trace-merged-paths.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { everyItemShaped, isShaped } from "../lib/shaped.ts";
import { budgetLine, ghApi, githubSummary, isSpent } from "./github-reads/github-budget.ts";
import type { IssueReply } from "./github-reads/github-events.types.ts";
import { LIST_MAX_PAGES, pagedList } from "./github-reads/github-merged-reads/listings.ts";
import { ingest } from "./ingest/store-ingest.ts";
import type { IngestReport } from "./ingest/store-ingest.types.ts";
import { ingestDeferrals } from "./ingest/store-ingest/deferral-logs.ts";
import { SETTLE_AFTER_MS, settleWakeOutcomes } from "./ingest/wake-outcome-settling.ts";
import { swimlane } from "./reports/swimlane.ts";
import { NOT_HELD, render, subjectsOf, waterfallsOf } from "./reports/trace-row-report.ts";
import { ingestLines } from "./reports/trace-row-report/ingest-lines.ts";
import { costReport, duplicatesLine, duplicatesReport, renderOutcomeSplit } from "./reports/trace-tables.ts";
import type { CrossReference, GhApiReader, GhFailure, HomeIngestRead, HomeMergePathsRead, IngestBound, IngestTranscriptsRun, LedgerReadRun, PullsClosingRead, ReportSourcesRead, RowIngestRead, RowSubjects, SubjectEvents, SwimlaneFile, SwimlanesWrite, TraceCommand, WeeklyReadRun, WindowIngestRead } from "./trace.types.ts";
import { HTML_FLAG, isAggregate, isCompactStore, isCost, isDuplicates, isFreshness, isIngest, isMap, isWakeCache, isWakeOutcomes, parseAggregateArguments, parseArguments, parseCompactStoreArguments, parseCostArguments, parseDuplicatesArguments, parseIngestArguments, parseMapArguments, parseWakeCacheArguments, parseWakeOutcomesArguments } from "./trace-arguments.ts";
import { MS_PER_DAY, MS_PER_HOUR, WEEK_DAYS } from "./trace-time.ts";

export { budgetedGh, budgetLine, githubSummary, httpStatusOf, meteredGhApi, splitHttp } from "./github-reads/github-budget.ts";
export { githubEventsOfMerged, githubEventsOfNamed } from "./github-reads/github-merged-reads.ts";
export { listMergedPulls, listOpenRows, readListings } from "./github-reads/github-merged-reads/listings.ts";
export { readMoves } from "./github-reads/github-merged-reads/row-reads.ts";
export { ingestDeferrals } from "./ingest/store-ingest/deferral-logs.ts";
export { servedWakeEvents, SETTLE_AFTER_MS, settleWakeOutcomes } from "./ingest/wake-outcome-settling.ts";
export { NOT_HELD, render, waterfallsOf } from "./reports/trace-row-report.ts";
export { renderOutcomeSplit } from "./reports/trace-tables.ts";
export { parseArguments } from "./trace-arguments.ts";
export { isAggregate, isMap, isWakeCache, parseAggregateArguments as parseAggregateArgs, parseMapArguments as parseMapArgs, parseWakeCacheArguments as parseWakeCacheArgs, parseWeek } from "./trace-arguments.ts";

const BYTES_PER_KB = 1024;

/** How often the clock's run settles wake outcomes (A11-514): hourly, not on every five-minute run. */
export const SETTLE_EVERY_MS = MS_PER_HOUR;

/** A stop of the run (the budget, the floor, a GitHub error that outlasted its tries) is a report: its message, exit 1, no stack. */
export async function mainOrReportStop() {
  try {
    await main();
    keepPeak(process.argv.slice(2));
  } catch (error) {
    reportStop(error);
  }
}

/** Keep what this process, run with `argv`, took at most, which `maxRSS` counts in kilobytes, for the next lease of its job. */
function keepPeak(argv: string[]): void {
  const job = measuredJob(argv);
  if (job !== null) recordPeak(job, process.resourceUsage().maxRSS * BYTES_PER_KB, { file: traceMemoryFile(), now: Date.now() });
}

/** The job whose peak memory a run of `argv` measures (HEY-249), or null for one that no lease is sized by. */
function measuredJob(argv: string[]): TraceJob | null {
  if (isIngest(argv)) return "ingest";
  if (isMap(argv)) return "map";
  return argv.includes(HTML_FLAG) ? "row" : null;
}
function reportStop(error: unknown) {
  if (!isSpent(error)) throw error;
  console.error((error as Error).message);
  process.exitCode = 1;
}

async function main() {
  const argv = process.argv.slice(2);
  const command = commandOf(argv);
  if (command === null) return mainRow(argv);
  return command();
}

/**
 * The command a run with these arguments is, as the function that runs it, or null for the report of one row.
 * @param argv the arguments of the command
 */
function commandOf(argv: string[]): TraceCommand | null {
  return storeCommandOf(argv) ?? reportCommandOf(argv);
}

/**
 * The command that keeps the store or reads its freshness, or null when the arguments name none.
 * @param argv the arguments of the command
 */
function storeCommandOf(argv: string[]): TraceCommand | null {
  if (isDuplicates(argv)) return mainDuplicates;
  if (isCost(argv)) return mainCost;
  if (isManagerSpend(argv)) return () => mainManagerSpend(argv);
  if (isCompactStore(argv)) return () => { const lines = compactStore(parseCompactStoreArguments(argv)); for (const line of lines) console.log(line); };
  if (isIngest(argv)) return mainIngest;
  if (isFreshness(argv)) return mainFreshness;
  return null;
}

/**
 * The command that reports on the store over a window, or null when the arguments name none.
 * @param argv the arguments of the command
 */
function reportCommandOf(argv: string[]): TraceCommand | null {
  if (isAggregate(argv)) return mainAggregate;
  if (isWakeCache(argv)) return mainWakeCache;
  if (isWakeOutcomes(argv)) return mainWakeOutcomes;
  if (isMap(argv)) return mainMap;
  return null;
}

/**
 * The report of one row or pull request: its events, in order, from the store and GitHub.
 * @param argv the arguments of the command
 */
async function mainRow(argv: string[]) {
  const { number, since, store: storePath, json, html, out } = parseArguments(argv);
  const rowRepository = await homeRowRepository();
  const { report: ingested } = ingestRowReport({ since, storePath, rowRepo: rowRepository });
  const gh = countingGh(ghApi);
  const { rows, prs } = resolveSubject(number, rowRepository, gh);
  const { github, events, held } = readRowStore({ storePath, rows, prs, rowRepo: rowRepository, gh, isText: !html && !json });
  const now = Date.now();
  if (html) return writeSwimlanes({ out: out as string, subjects: subjectsOf({ rows, prs, number, events }), now, github });
  console.log(json ? JSON.stringify({ number, rows, prs, github, waterfalls: waterfallsOf({ rows, prs, number, events, now }), events: repriceEvents(events).map(storedFormOf) }, null, 2) : render({ number, rows, prs, events, ingest: ingested, github, held, now }));
}

/**
 * The repository the rows of the home project are in, as owner/name.
 */
async function homeRowRepository(): Promise<string> {
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  return homeProjectDeclaration().tracker[0].repo;
}

/**
 * The transcripts, the wake ledger and the gh ledgers of the home, ingested into the store for one row's report.
 * @param ingest the window, the store path and the repository of the rows
 * @param ingest.since the earliest modification time read
 * @param ingest.storePath the path of the store
 * @param ingest.rowRepo the repository of the rows, as owner/name
 */
function ingestRowReport({ since, storePath, rowRepo }: RowIngestRead) {
  const cache = stateEntryPath("");
  const ledger = parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8"));
  return ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo, storePath, ghLedgers: ghLedgerFiles(), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache) });
}

function mainDuplicates() {
  const { store } = parseDuplicatesArguments(process.argv.slice(2));
  const found = duplicateIds(store);
  for (const line of duplicatesReport(found, store)) console.log(line);
  if (found.ids.size > 0) process.exitCode = 1;
}

function mainCost() {
  const { by, since, store } = parseCostArguments(process.argv.slice(2));
  const { events, count } = costEvents(store, since);
  const lines = costReport(costBy(repriceEvents(events), by, since), { by, since, store, events: count });
  for (const line of lines) console.log(line);
}

/**
 * What `number` is about, by `gh api` on the REST pool: when it is a pull request, the rows it closes; when it is a row, itself; and in both cases every pull request
 * that closes one of those rows. A call that fails THROWS: an empty answer from a failed call would print a trace that silently lacks the standing leads' turns.
 * `gh` is `gh api <args>` parsed; a parameter so a test can hand it a fixture.
 * @param number the row or pull request number
 * @param rowRepository the repository of the rows, as owner/name
 * @param gh the reader of gh api answers
 */
export function resolveSubject(number: number, rowRepository: string, gh: GhApiReader = ghApi): RowSubjects {
  const pull = askPull(number, rowRepository, gh);
  const rows = pull ? rowsClosedBy(pull.body ?? "", rowRepository) : [number];
  const prs = new Set(pull ? [number] : []);
  const closing = rows.flatMap((row) => pullsClosing({ row, rowRepo: rowRepository, gh }));
  for (const found of closing) prs.add(found);
  return { rows, prs: [...prs] };
}

/**
 * The pull requests of `rowRepo` whose body closes `row`, from the row's own timeline: a pull request that names a row leaves a `cross-referenced` event on it, carrying the pull request
 * and its body. This is the row's timeline, a REST list on the `core` pool, where the search API (30 calls a minute per user) is not used. A mention that closes nothing, or closes another
 * repository's row, is not a link, and a pull request of another repository is not read under `rowRepo`.
 * @param asked the row, the repository it lives in, and the gh reader
 * @param asked.row the row whose timeline is read
 * @param asked.rowRepo the repository of the row, as owner/name
 * @param asked.gh the reader of gh api answers
 */
function pullsClosing({ row, rowRepo, gh }: PullsClosingRead): number[] {
  const { items, reached } = pagedList({ gh, path: `repos/${rowRepo}/issues/${row}/timeline` });
  if (!reached) throw new Error(`gh api repos/${rowRepo}/issues/${row}/timeline: more than ${LIST_MAX_PAGES} pages; refusing to name the pull requests of a row on part of its timeline`);
  const sources = everyItemShaped<CrossReference>(items, `the timeline of ${rowRepo}#${row}`).flatMap((event) => closingSourceOf(event, rowRepo));
  return sources.filter((issue) => rowsClosedBy(issue.body ?? "", rowRepo).includes(row)).map((issue) => issue.number);
}

/**
 * The pull request of `rowRepo` a timeline event names, in an array of one, or none when the event names none.
 * @param event one event of the row's timeline
 * @param rowRepository the repository of the row, as owner/name
 */
function closingSourceOf(event: CrossReference, rowRepository: string) {
  const issue = event.event === "cross-referenced" ? event.source?.issue : undefined;
  return issue?.pull_request && String(issue.repository_url).endsWith(`/repos/${rowRepository}`) ? [issue] : [];
}

/**
 * The pull request numbered `number`, or `null` on a 404 (it is a row); any other failure throws.
 * @param number the number asked about
 * @param rowRepository the repository of the rows, as owner/name
 * @param gh the reader of gh api answers
 */
function askPull(number: number, rowRepository: string, gh: GhApiReader) {
  try {
    const reply = gh([`repos/${rowRepository}/pulls/${number}`]);
    return isShaped<IssueReply>(reply) ? presentFields<IssueReply>(reply) : null;
  } catch (error) {
    if (!/404|Not Found/.test(String((error as GhFailure).stderr ?? error))) throw error;
    return null;
  }
}

/**
 * One run's ingest half: load the state, ingest the transcripts, then the `gh` call ledgers (whose calls are keyed to the turns just written) and the deferral logs, and save the state once the events are
 * in. The state is saved even when a file failed, because the files that did not fail were read. The ingest goes through the store's index and holds none of its events: a report asks the index for what it prints.
 * @param run the roots, ledgers, window and store path of one run
 * @param run.root the transcripts' root directory
 * @param run.codexRoot the Codex sessions' root directory, or null for none
 * @param run.since the earliest modification time read
 * @param run.ledger the entries of the wake ledger
 * @param run.rowRepo the repository of the rows, as owner/name
 * @param run.storePath the path of the store
 * @param run.ghLedgers the gh call ledger files
 * @param run.deferralLogs the deferral log files
 * @param run.promptLogs the prompt:session log files
 * @param run.servedLogs the served-by-run files
 * @param run.now the time of the run
 * @param run.light whether this is the clock's run, which settles wake outcomes only hourly
 */
export function ingestTranscripts({ root, codexRoot, since, ledger, rowRepo, storePath, ghLedgers = [], deferralLogs = [], promptLogs = [], servedLogs = [], now = Date.now(), light = false }: IngestTranscriptsRun) {
  return ingestThroughIndex({ root, codexRoot, since, ledger, rowRepo, storePath, ghLedgers, deferralLogs, promptLogs, servedLogs, now, light });
}

/** The run of `asked` with the store's index open over it, and the duplicates the index holds after it. */
function ingestThroughIndex(asked: Omit<IngestBound, "index">) {
  using index = openTraceIndex(asked.storePath);
  return { report: ingestRun({ ...asked, index }), duplicates: index.duplicates() };
}

/**
 * A run of the clock (`--ingest`) settles wake outcomes when an hour has passed since the last did; every other caller always does.
 * @param bound the roots, ledgers, window and store of the run
 */
function ingestRun(bound: IngestBound) {
  const statePath = stateFileFor(bound.storePath);
  const { state, coldStart } = loadState({ statePath, storePath: bound.storePath, now: bound.now, since: bound.since });
  const isHourly = bound.now - (state.lastRekeyAt ?? 0) >= SETTLE_EVERY_MS;
  const lightRun = bound.light && !isHourly;
  const { state: afterTranscripts, ...report } = ingest({ root: bound.root, codexRoot: bound.codexRoot, since: bound.since, ledger: bound.ledger, rowRepo: bound.rowRepo, index: bound.index, state, coldStart, now: bound.now });
  const { calls, deferrals, outcomes } = ledgerReports({ bound, hourly: isHourly, afterTranscripts, lightRun });
  saveState(statePath, { ...(deferrals?.state ?? calls?.state ?? afterTranscripts), storeBytes: existsSync(bound.storePath) ? statSync(bound.storePath).size : 0 });
  const rebuilt = bound.index.rebuilt();
  return { ...report, hourly: isHourly, light: lightRun, ...(rebuilt && { indexRebuilt: rebuilt }), ...(calls && { ghCalls: calls.report }), ...(deferrals && { deferrals: deferrals.report }), ...(outcomes && { outcomes }) };
}

/**
 * Outcomes are settled after the ledgers, because a wake's outcome is read from the calls just keyed.
 * @param ledgers the run's bound, whether the hour has passed, the state after the transcripts, and the light flag
 * @param ledgers.bound the bound of the run
 * @param ledgers.hourly whether an hour has passed since outcomes were last settled
 * @param ledgers.afterTranscripts the state after the transcripts were read
 * @param ledgers.lightRun whether this is a light run
 */
function ledgerReports({ bound, hourly, afterTranscripts, lightRun }: LedgerReadRun) {
  const calls = bound.ghLedgers.length > 0 ? ingestGhCalls({ ledgers: bound.ghLedgers, index: bound.index, state: hourly ? { ...afterTranscripts, lastRekeyAt: bound.now } : afterTranscripts, now: bound.now }) : null;
  const deferrals = bound.deferralLogs.length > 0 ? ingestDeferrals({ logs: bound.deferralLogs, rowRepo: bound.rowRepo, index: bound.index, state: calls?.state ?? afterTranscripts, now: bound.now }) : null;
  const outcomes = bound.ghLedgers.length > 0 || bound.servedLogs.length > 0 ? settleWakeOutcomes({ index: bound.index, ghLedgers: bound.ghLedgers, promptLogs: bound.promptLogs, servedLogs: bound.servedLogs, now: bound.now, light: lightRun }) : null;
  return { calls, deferrals, outcomes };
}

/**
 * Under `--json 1` the log lines go to stderr, so stdout is the JSON and nothing before it. A skipped spare-cycles line is named, never silently dropped: the aggregate still prints, and says what it did not read.
 */
async function mainAggregate() {
  const { since, store: storePath, json, budget } = parseAggregateArguments(process.argv.slice(2));
  const { rowRepo, cache, now, ledger, events, ingested, pulls, openRows, unreadRows, github, moves, trackerOf } = await readSources({ since, storePath, budget, log: json ? console.error : console.log, select: ofAggregate });
  const starts = Array.from({ length: Math.floor((weekStart(now) - since) / (WEEK_DAYS * MS_PER_DAY)) + 1 }, (_, week) => since + week * WEEK_DAYS * MS_PER_DAY);
  const { readings, unreadable, skippedInstances } = wakesPerRowByWeek({ starts, pulls, rowRepo, claims: claimsOf(events), ledger, cache });
  const held = { from: ingested.firstRunSince, basis: `the ingest state's first run, ${new Date(ingested.firstRunAt).toISOString()}, over transcripts modified after that time` };
  const { paths: pullPaths, note } = await readMergePathsOfHome({ rowRepo, since });
  const result = aggregate({ events, pulls, rowRepo, now, since, held, readings, unreadable: [...new Set([...ingested.failed, ...unreadable])], unreadRows, openRows: openRows ?? undefined, moves, pullPaths, trackerOf });
  const skipped = skippedInstances > 0 ? [`spare-cycles: ${skippedInstances} unparseable line${skippedInstances === 1 ? "" : "s"} skipped, not read as instances (agent-org#1122)`] : [];
  if (json) for (const line of skipped) console.error(line);
  console.log(json ? JSON.stringify(result, null, 2) : renderAggregate(result, { ingestFooter: ["", ...ingestLines(ingested), githubSummary({ github, budget, unread: unreadRows.length }), ...(note ? [note] : []), ...skipped, NOT_HELD] }));
}

/**
 * The changed paths of the merged pull requests, read from the home checkout's own `origin/main`.
 * @param reading the repository of the rows and the start of the window
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.since the earliest merge time
 */
async function readMergePathsOfHome({ rowRepo, since }: HomeMergePathsRead) {
  const { HOME_CHECKOUT } = await import("../project/project-config.ts");
  return readMergePaths({ checkout: HOME_CHECKOUT, rowRepo, since });
}

/**
 * wakes-per-row's reading of each week, from the same pulls, so its counts are the ones the aggregate compares its own with.
 * @param weeks the start of each week and what the weeks are read from
 * @param weeks.starts the start of each week, in milliseconds
 * @param weeks.pulls the merged pull requests
 * @param weeks.rowRepo the repository of the rows, as owner/name
 * @param weeks.claims when each row was claimed
 * @param weeks.ledger the entries of the wake ledger
 * @param weeks.cache the directory of the wake ledger and the instances
 */
function wakesPerRowByWeek({ starts, pulls, rowRepo, claims, ledger, cache }: WeeklyReadRun) {
  const transcripts = readTranscripts(join(homedir(), ".claude", "projects"), starts[0]);
  const { instances, skipped } = readInstances(cache);
  const claimedAt = new Map([...claims].map(([row, at]) => [row, at as number | null]));
  const readings = new Map(starts.map((start) => [start, measure({ window: { from: start, to: start + WEEK_DAYS * MS_PER_DAY }, pulls, transcripts, ledger, instances, claimedAt, rowRepo }).rows]));
  return { readings, unreadable: transcripts.flatMap((transcript) => (transcript.ok ? [] : [transcript.file])), skippedInstances: skipped };
}

/**
 * What both reports read: the transcripts, the wake ledger and the `gh` call ledgers ingested into the store, the merged pull requests and open rows listed, and what GitHub saw of the merged rows
 * read into the store, within the call budget. `log` receives the budget line before anything is read.
 * The events the report prints from are what `select` asks the index for, once everything is in the store.
 * The package moves are read before the long reading that can spend the budget, one counted call each. The named subjects are read after the merged reading is in the store, so a subject it read is not read twice. The rows' trackers are read last, one call each, so the events above do not lose the budget to them. Validators are saved after the events are in the store, since a validator is kept only for a reading the store already holds.
 * @param sources what is read: the window, the store, the call budget, the log and the events wanted
 * @param sources.since the earliest time read
 * @param sources.storePath the path of the store
 * @param sources.budget the most gh api calls the run may make
 * @param sources.log where the budget line goes
 * @param sources.select the events the report prints from
 */
async function readSources({ since, storePath, budget, log, select }: ReportSourcesRead) {
  log(budgetLine({ budget }));
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const declaration = homeProjectDeclaration();
  const rowRepository = declaration.tracker[0].repo;
  const cache = stateEntryPath("");
  const now = Date.now();
  const { ledger, ingested } = ingestedOf({ since, storePath, rowRepo: rowRepository, cache, now });
  const { github, events } = readSourcesStore({ storePath, select, declaration, rowRepo: rowRepository, since, now, budget });
  return { rowRepo: rowRepository, cache, now, ledger, events, ingested, pulls: github.pulls, openRows: github.openRows, unreadRows: github.unreadRows, github: github.summary, moves: github.moves, trackerOf: github.trackerOf };
}

/**
 * The transcripts, the wake ledger and the gh ledgers ingested into the store, and the ingest report.
 * @param ingest the window, the store path, the repository of the rows, the cache directory, and the time
 * @param ingest.since the earliest time read
 * @param ingest.storePath the path of the store
 * @param ingest.rowRepo the repository of the rows, as owner/name
 * @param ingest.cache the directory of the wake ledger
 * @param ingest.now the time of the run
 */
function ingestedOf({ since, storePath, rowRepo, cache, now }: WindowIngestRead) {
  const ledger = parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8"));
  const { report: ingested } = ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo, storePath, ghLedgers: ghLedgerFiles(), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache), now });
  return { ledger, ingested };
}

async function mainMap() {
  const { since, store: storePath, out, budget, filter } = parseMapArguments(process.argv.slice(2));
  const { rowRepo, now, events, pulls, unreadRows, github } = await readSources({ since, storePath, budget, log: console.log, select: ofMap });
  writeFileSync(out, buildMap({ events: repriceEvents(events), pulls, rowRepo, window: { from: since, to: now }, filter, generatedAt: now }));
  console.log(`wrote ${out}: the merged rows since ${new Date(since).toISOString()}; ${githubSummary({ github, budget, unread: unreadRows.length })}`);
}

/** The first turn after each wake needs the transcripts and the wake ledger and nothing from GitHub, so it makes no `gh` call. */
/**
 * `--html --out <path>`: one page, the swimlane of the row. A number that names several rows (a pull request closing two) writes one page per row, the row's number before the extension, so none overwrites another.
 * @param swimlanes the file to write, the subjects, the time, and the GitHub reading
 * @param swimlanes.out the path to write, with its extension
 * @param swimlanes.subjects the rows or pull request and their events
 * @param swimlanes.now the time of the reading
 * @param swimlanes.github the GitHub calls made, the events read, and the events new to the store
 */
export function writeSwimlanes({ out, subjects, now, github }: SwimlanesWrite) {
  const isSeveral = subjects.length > 1;
  for (const subject of subjects) {
    const path = isSeveral ? out.replace(/(\.html?)?$/, (extension) => `-${subject.title.replaceAll(/\W+/g, "-")}${extension}`) : out;
    writeSwimlane(subject, { path, now, github });
  }
}

function writeSwimlane({ title, found }: SubjectEvents, { path, now, github }: SwimlaneFile) {
  writeFileSync(path, swimlane({ events: found, now, title }));
  console.log(`wrote ${path}: the swimlane of ${title}, ${found.length} events; GitHub: ${github.calls} REST calls (gh api), ${github.added} events new to the store`);
}

/**
 * `--ingest`: the store's clock (agent-org#498). Ingest and save the state, print the one-line report, render nothing and call no GitHub: the reading commands decide what is shown, and the
 * publisher's pull-request and row listings are not what keeps the store fresh.
 * A duplicate id is a store that over-counts under any reader that sums its lines, so above zero the run fails, as an unreadable file does. The index records them as it reads new lines, so every run says.
 */
async function mainIngest() {
  const { since, store: storePath } = parseIngestArguments(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { report, duplicates } = ingestHome({ since, storePath, rowRepo: homeProjectDeclaration().tracker[0].repo, light: true });
  for (const line of ingestSummary(report)) console.log(line);
  console.log(duplicatesLine(duplicates));
  if (ingestFailures(report).length > 0 || duplicates.ids.size > 0) process.exitCode = 1;
}

/**
 * Every file the run could not read, across the three sources it ingests: the transcripts, the `gh` call ledgers and the deferral logs each report their own `failed`, and a clock that
 * counted only the first would stay green over a ledger it was not ingesting. A file that is merely absent is not a failure (a host with no Codex, no deferral log yet).
 * @param ingested the ingest report
 */
function ingestFailures(ingested: IngestReport): string[] {
  return [...ingested.failed, ...(ingested.ghCalls?.failed ?? []), ...(ingested.deferrals?.failed ?? []), ...(ingested.outcomes?.failed ?? [])];
}

/**
 * What `--ingest` prints: one line (read, unchanged, added, failed), the failed files under it, and a cold start said as one. `added` is every kind of event the run appended.
 * @param ingested the ingest report
 */
function ingestSummary(ingested: IngestReport): string[] {
  const added = ingested.added + (ingested.ghCalls?.added ?? 0) + (ingested.deferrals?.added ?? 0);
  const failures = ingestFailures(ingested);
  const counted = `ingest: ${ingested.read} transcripts read, ${ingested.unchanged} unchanged, ${added} events added, ${failures.length} failed`
    + `${ingested.heldBack > 0 ? `, ${ingested.heldBack} messages held back (written in the last 5 minutes)` : ""}`;
  return [levelLine(counted, failures.length === 0 ? "info" : "error"),
  ...failures.map((failure) => `  failed: ${failure}`), ...(ingested.coldStart ? [`  COLD START: ${ingested.coldStart}`] : []), ...(ingested.indexRebuilt ? [`  index built from the store: ${ingested.indexRebuilt}`] : [])];
}

/**
 * THE INGEST OF A HOST'S HOME as `--ingest` runs it: the transcripts of Claude Code and Codex, the wake ledger, the `gh` call ledgers and the deferral log, with the same roots and ledgers
 * `trace -- <row>` and `--aggregate` name, so the store a clock-driven `--ingest` fills is the store a reading command would have filled. It reaches no GitHub.
 * @param ingest the window and store of one ingest
 * @param ingest.since the earliest modification time read
 * @param ingest.storePath the path of the store
 * @param ingest.rowRepo the repository of the rows, as owner/name
 * @param ingest.light whether this is a light run
 */
function ingestHome({ since, storePath, rowRepo, light = false }: HomeIngestRead) {
  const home = homedir();
  const cache = stateEntryPath("", { home });
  const ledger = parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8"));
  return ingestTranscripts({
    root: join(home, ".claude", "projects"), codexRoot: join(home, ".codex", "sessions"), since, ledger, rowRepo, storePath,
    ghLedgers: ghLedgerFiles(home), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache), servedLogs: [join(cache, "served-by-run")], now: Date.now(), light,
  });
}

/** `--freshness`: the store's newest turn against the clock, read from its tail; exit 1 when it is stale, so a unit or a person can act on the code. */
function mainFreshness() {
  const { store: storePath } = parseIngestArguments(process.argv.slice(2));
  const now = Date.now();
  const reading = storeFreshness({ storePath, now, roots: transcriptRoots(homedir()) });
  console.log(freshnessLine(reading));
  if (reading.stale) process.exitCode = 1;
}

async function mainWakeCache() {
  const { since, until, store: storePath, json } = parseWakeCacheArguments(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const rowRepository = homeProjectDeclaration().tracker[0].repo;
  const now = Date.now();
  const ledger = parseLedger(readFileSync(stateEntryPath("wake-ledger"), "utf8"));
  const { report: ingested } = ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo: rowRepository, storePath, now });
  using index = openTraceIndex(storePath);
  const report = wakeCache({ events: repriceEvents(wakeCacheEvents(index)), window: { from: since, to: until } });
  console.log(json ? JSON.stringify(report, null, 2) : renderWakeCache(report, { footer: ["", ...ingestLines(ingested)] }));
}

/** `--wake-outcomes`: ingest (which settles the outcomes of the wakes whose windows have closed), then print the split of the window's wakes. */
async function mainWakeOutcomes() {
  const { since, until, store: storePath, json } = parseWakeOutcomesArguments(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { report: ingested } = ingestHome({ since, storePath, rowRepo: homeProjectDeclaration().tracker[0].repo });
  using index = openTraceIndex(storePath);
  const split = outcomeSplit({ events: wakeOutcomeEvents(index, { from: since, to: until }), window: { from: since, to: until } });
  const reader = `reader: outcome and runId of each wake event, set by \`settleWakeOutcomes\` (src/trace/trace.ts) from the \`gh\` ledgers' lines in the store, the turns' command text and tool calls, and the two prompt:session logs; `
    + `${ingested.outcomes?.countedHours ?? 0} UTC hours are counted by the ledger with no shortfall in the store; ${ingested.outcomes?.settled ?? 0} wake outcomes written by this run, ${ingested.outcomes?.pending ?? 0} waiting for a batch (written together once the oldest is ${SETTLE_AFTER_MS / MS_PER_HOUR} hours old)`;
  console.log(json ? JSON.stringify(split, null, 2) : renderOutcomeSplit(split, { footer: ["", reader, ...ingestLines(ingested)] }));
}
