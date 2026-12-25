#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: trace -- every model turn, wake and GitHub event of one row, in order (a11ign/a11ign#3494, first and second slices).
import { levelLine } from "../lib/level-line.ts";
import { DEFERRAL_LOG_FILE } from "../queue/deferral-log.ts";
import { loadState, saveState, stateFileFor } from "./ingest-state.ts";
import type { IngestState } from "./ingest-state.types.ts";
import { type LedgerEntry, type PullRequest, measure, parseLedger, readInstances, readTranscripts, rowsClosedBy } from "../readings/wakes-per-row.ts";
import { type TraceEvent, type TraceIndex, appendThroughIndex, compactStore, costBy, duplicateIds, eventsForRow, openStore, openTraceIndex, outcomeSplit, readStore, repriceEvents } from "./store.ts";
import { recordPeak, traceMemoryFile } from "./memory-share.ts";
import type { TraceJob } from "./memory-share.types.ts";
import { aggregate, claimsOf, renderAggregate, weekStart } from "./aggregate.ts";
import { buildMap } from "./map.ts";
import { countingGh, readGithubEvents } from "./github-events.ts";
import { join } from "node:path";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { freshnessLine, storeFreshness, transcriptRoots } from "./freshness.ts";
import { homedir } from "node:os";
import { ingestGhCalls } from "./gh-calls.ts";
import { isManagerSpend, mainManagerSpend } from "./manager-spend.ts";
import { pathToFileURL } from "node:url";
import { renderWakeCache, wakeCache } from "./wake-cache.ts";
import { ghLedgerFiles, promptLogFiles } from "./trace-host-files.ts";
import { readGithubOf } from "./trace-github-reading.ts";
import { readMergePaths } from "./trace-merged-paths.ts";
export { parseMergePaths, readMergePaths } from "./trace-merged-paths.ts";
export { PROMPT_LOG_FILES } from "./trace-host-files.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { swimlane } from "./swimlane.ts";
import { budgetLine, ghApi, githubSummary, isSpent } from "./github-budget.ts";
import { LIST_MAX_PAGES, pagedList } from "./github-merged-reads.ts";
import { ingest, ingestDeferrals } from "./store-ingest.ts";
import type { IngestReport } from "./store-ingest.types.ts";
import { parseArguments } from "./trace-arguments.ts";
import { HTML_FLAG, isAggregate, isCompactStore, isCost, isDuplicates, isFreshness, isIngest, isMap, isWakeCache, isWakeOutcomes, parseAggregateArguments as parseAggregateArgs, parseCompactStoreArguments as parseCompactStoreArgs, parseCostArguments as parseCostArgs, parseDuplicatesArguments as parseDuplicatesArgs, parseIngestArguments as parseIngestArgs, parseMapArguments as parseMapArgs, parseWakeCacheArguments as parseWakeCacheArgs, parseWakeOutcomesArguments as parseWakeOutcomesArgs } from "./trace-arguments.ts";
import { NOT_HELD, ingestLines, render, subjectsOf, waterfallsOf } from "./trace-row-report.ts";
import { costReport, duplicatesLine, duplicatesReport, renderOutcomeSplit, tickHealthFooter } from "./trace-tables.ts";
import { MS_PER_DAY, MS_PER_HOUR, WEEK_DAYS } from "./trace-time.ts";
import { SETTLE_AFTER_MS, settleWakeOutcomes } from "./wake-outcome-settling.ts";
export { budgetLine, budgetedGh, githubSummary, httpStatusOf, meteredGhApi, splitHttp } from "./github-budget.ts";
export { githubEventsOfMerged, githubEventsOfNamed, listMergedPulls, listOpenRows, readListings, readMoves } from "./github-merged-reads.ts";
export { ingestDeferrals } from "./store-ingest.ts";
export { parseArguments } from "./trace-arguments.ts";
export { isAggregate, isMap, isWakeCache, parseAggregateArguments as parseAggregateArgs, parseMapArguments as parseMapArgs, parseWakeCacheArguments as parseWakeCacheArgs, parseWeek } from "./trace-arguments.ts";
export { NOT_HELD, render, waterfallsOf } from "./trace-row-report.ts";
export { renderOutcomeSplit, tickHealthFooter } from "./trace-tables.ts";
export { SETTLE_AFTER_MS, servedWakeEvents, settleWakeOutcomes } from "./wake-outcome-settling.ts";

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
function commandOf(argv: string[]): (() => unknown) | null {
  return storeCommandOf(argv) ?? reportCommandOf(argv);
}

/**
 * The command that keeps the store or reads its freshness, or null when the arguments name none.
 * @param argv the arguments of the command
 */
function storeCommandOf(argv: string[]): (() => unknown) | null {
  if (isDuplicates(argv)) return mainDuplicates;
  if (isCost(argv)) return mainCost;
  if (isManagerSpend(argv)) return () => mainManagerSpend(argv);
  if (isCompactStore(argv)) return () => void compactStore(parseCompactStoreArgs(argv)).forEach((line) => console.log(line));
  if (isIngest(argv)) return mainIngest;
  if (isFreshness(argv)) return mainFreshness;
  return null;
}

/**
 * The command that reports on the store over a window, or null when the arguments name none.
 * @param argv the arguments of the command
 */
function reportCommandOf(argv: string[]): (() => unknown) | null {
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
  const rowRepo = await homeRowRepo();
  const { store, report: ingested } = ingestRowReport({ since, storePath, rowRepo });
  const gh = countingGh(ghApi);
  const { rows, prs } = resolveSubject(number, rowRepo, gh);
  const github = readRowGithub({ rows, prs, rowRepo, gh, store });
  const events = eventsForRow(store.events, { rows, prs });
  const now = Date.now();
  if (html) return writeSwimlanes({ out: out as string, subjects: subjectsOf({ rows, prs, number, events }), now, github });
  console.log(json ? JSON.stringify({ number, rows, prs, github, waterfalls: waterfallsOf({ rows, prs, number, events, now }), events: repriceEvents(events) }, null, 2) : render({ number, rows, prs, events, ingest: ingested, github, held: store.events, now }));
}

/**
 * The repository the rows of the home project are in, as owner/name.
 */
async function homeRowRepo(): Promise<string> {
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
function ingestRowReport({ since, storePath, rowRepo }: { since: number; storePath: string; rowRepo: string; }) {
  const cache = stateEntryPath("");
  return ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger: parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8")), rowRepo, storePath, ghLedgers: ghLedgerFiles(), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache) });
}

/**
 * The GitHub reading of one row's report: its events are read and appended to the store.
 * @param reading the rows and pull requests, the repository, the reader and the store
 * @param reading.rows the rows the number is about
 * @param reading.prs the pull requests that close them
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.gh the counting reader of gh api answers
 * @param reading.store the open store
 */
function readRowGithub({ rows, prs, rowRepo, gh, store }: { rows: number[]; prs: number[]; rowRepo: string; gh: ReturnType<typeof countingGh>; store: ReturnType<typeof openStore>; }) {
  const seen = readGithubEvents({ rows, prs, repo: rowRepo, gh });
  return { calls: gh.calls, read: seen.length, added: appendThroughIndex(store, seen).added };
}

function mainDuplicates() {
  const { store } = parseDuplicatesArgs(process.argv.slice(2));
  const found = duplicateIds(store);
  for (const line of duplicatesReport(found, store)) console.log(line);
  if (found.ids.size > 0) process.exitCode = 1;
}

function mainCost() {
  const { by, since, store } = parseCostArgs(process.argv.slice(2));
  const events = repriceEvents(readStore(store));
  for (const line of costReport(costBy(events, by, since), { by, since, store, events: events.length })) console.log(line);
}

/**
 * What `number` is about, by `gh api` on the REST pool: when it is a pull request, the rows it closes; when it is a row, itself; and in both cases every pull request
 * that closes one of those rows. A call that fails THROWS: an empty answer from a failed call would print a trace that silently lacks the standing leads' turns.
 * `gh` is `gh api <args>` parsed; a parameter so a test can hand it a fixture.
 * @param number the row or pull request number
 * @param rowRepo the repository of the rows, as owner/name
 * @param gh the reader of gh api answers
 */
export function resolveSubject(number: number, rowRepo: string, gh: (args: string[]) => any = ghApi): { rows: number[]; prs: number[]; } {
  const pull = askPull(number, rowRepo, gh);
  const rows = pull ? rowsClosedBy(pull.body ?? "", rowRepo) : [number];
  const prs = new Set(pull ? [number] : []);
  for (const row of rows) for (const found of pullsClosing({ row, rowRepo, gh })) prs.add(found);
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
function pullsClosing({ row, rowRepo, gh }: { row: number; rowRepo: string; gh: (args: string[]) => any; }): number[] {
  const { items, reached } = pagedList({ gh, path: `repos/${rowRepo}/issues/${row}/timeline` });
  if (!reached) throw new Error(`gh api repos/${rowRepo}/issues/${row}/timeline: more than ${LIST_MAX_PAGES} pages; refusing to name the pull requests of a row on part of its timeline`);
  const sources = items.filter((event) => event.event === "cross-referenced" && event.source?.issue?.pull_request && String(event.source.issue.repository_url).endsWith(`/repos/${rowRepo}`)).map((event) => event.source.issue);
  return sources.filter((issue) => rowsClosedBy(issue.body ?? "", rowRepo).includes(row)).map((issue) => issue.number);
}

/**
 * The pull request numbered `number`, or `null` on a 404 (it is a row); any other failure throws.
 * @param number the number asked about
 * @param rowRepo the repository of the rows, as owner/name
 * @param gh the reader of gh api answers
 */
function askPull(number: number, rowRepo: string, gh: (args: string[]) => any) {
  try {
    return gh([`repos/${rowRepo}/pulls/${number}`]);
  } catch (cause) {
    if (!/404|Not Found/.test(String((cause as { stderr?: string }).stderr ?? cause))) throw cause;
    return null;
  }
}

/**
 * One run's ingest half: load the state, ingest the transcripts, then the `gh` call ledgers (whose calls are keyed to the turns just written) and the deferral logs, and save the state once the events are
 * in. The state is saved even when a file failed, because the files that did not fail were read. The ingest goes through the store's index and holds none of its events: `store` is read the first time a
 * report asks for it, and never by a run that prints none. `readEvents` is a parameter so a test can count those reads.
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
 * @param readEvents how the store is read, so a test can count the reads
 */
export function ingestTranscripts({ root, codexRoot = null, since, ledger, rowRepo, storePath, ghLedgers = [], deferralLogs = [], promptLogs = [], servedLogs = [], now = Date.now(), light = false }: { root: string; codexRoot?: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers?: string[]; deferralLogs?: string[]; promptLogs?: string[]; servedLogs?: string[]; now?: number; light?: boolean; }, readEvents: (path: string) => TraceEvent[] = readStore) {
  const { report, duplicates } = ingestThroughIndex({ root, codexRoot, since, ledger, rowRepo, storePath, ghLedgers, deferralLogs, promptLogs, servedLogs, now, light });
  let held: ReturnType<typeof openStore> | undefined;
  return { report, duplicates, get store() { return (held ??= openStore(storePath, readEvents)); } };
}

/** The run of `asked` with the store's index open over it, and the duplicates the index holds after it. */
function ingestThroughIndex(asked: Omit<IngestBound, "index">) {
  const index = openTraceIndex(asked.storePath);
  try {
    return { report: ingestRun({ ...asked, index }), duplicates: index.duplicates() };
  } finally {
    index.close();
  }
}

type IngestBound = Readonly<{ root: string; codexRoot: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers: string[]; deferralLogs: string[]; promptLogs: string[]; servedLogs: string[]; now: number; light: boolean; index: TraceIndex; }>;

/**
 * A run of the clock (`--ingest`) settles wake outcomes when an hour has passed since the last did; every other caller always does.
 * @param bound the roots, ledgers, window and store of the run
 */
function ingestRun(bound: IngestBound) {
  const statePath = stateFileFor(bound.storePath);
  const { state, coldStart } = loadState({ statePath, storePath: bound.storePath, now: bound.now, since: bound.since });
  const hourly = bound.now - (state.lastRekeyAt ?? 0) >= SETTLE_EVERY_MS;
  const lightRun = bound.light && !hourly;
  const { state: afterTranscripts, ...report } = ingest({ root: bound.root, codexRoot: bound.codexRoot, since: bound.since, ledger: bound.ledger, rowRepo: bound.rowRepo, index: bound.index, state, coldStart, now: bound.now });
  const { calls, deferrals, outcomes } = ledgerReports({ bound, hourly, afterTranscripts, lightRun });
  saveState(statePath, { ...(deferrals?.state ?? calls?.state ?? afterTranscripts), storeBytes: existsSync(bound.storePath) ? statSync(bound.storePath).size : 0 });
  const rebuilt = bound.index.rebuilt();
  return { ...report, hourly, light: lightRun, ...(rebuilt ? { indexRebuilt: rebuilt } : {}), ...(calls ? { ghCalls: calls.report } : {}), ...(deferrals ? { deferrals: deferrals.report } : {}), ...(outcomes ? { outcomes } : {}) };
}

/**
 * Outcomes are settled after the ledgers, because a wake's outcome is read from the calls just keyed.
 * @param ledgers the run's bound, whether the hour has passed, the state after the transcripts, and the light flag
 * @param ledgers.bound the bound of the run
 * @param ledgers.hourly whether an hour has passed since outcomes were last settled
 * @param ledgers.afterTranscripts the state after the transcripts were read
 * @param ledgers.lightRun whether this is a light run
 */
function ledgerReports({ bound, hourly, afterTranscripts, lightRun }: { bound: IngestBound; hourly: boolean; afterTranscripts: IngestState; lightRun: boolean; }) {
  const calls = bound.ghLedgers.length > 0 ? ingestGhCalls({ ledgers: bound.ghLedgers, index: bound.index, state: hourly ? { ...afterTranscripts, lastRekeyAt: bound.now } : afterTranscripts, now: bound.now }) : null;
  const deferrals = bound.deferralLogs.length > 0 ? ingestDeferrals({ logs: bound.deferralLogs, rowRepo: bound.rowRepo, index: bound.index, state: calls?.state ?? afterTranscripts, now: bound.now }) : null;
  const outcomes = bound.ghLedgers.length > 0 || bound.servedLogs.length > 0 ? settleWakeOutcomes({ index: bound.index, ghLedgers: bound.ghLedgers, promptLogs: bound.promptLogs, servedLogs: bound.servedLogs, now: bound.now, light: lightRun }) : null;
  return { calls, deferrals, outcomes };
}

/**
 * Under `--json 1` the log lines go to stderr, so stdout is the JSON and nothing before it. A skipped spare-cycles line is named, never silently dropped: the aggregate still prints, and says what it did not read.
 */
async function mainAggregate() {
  const { since, store: storePath, json, budget } = parseAggregateArgs(process.argv.slice(2));
  const { rowRepo, cache, now, ledger, store, ingested, pulls, openRows, unreadRows, github, moves, trackerOf } = await readSources({ since, storePath, budget, log: json ? console.error : console.log });
  const starts = Array.from({ length: Math.floor((weekStart(now) - since) / (WEEK_DAYS * MS_PER_DAY)) + 1 }, (_, week) => since + week * WEEK_DAYS * MS_PER_DAY);
  const { readings, unreadable, skippedInstances } = wakesPerRowByWeek({ starts, pulls, rowRepo, claims: claimsOf(store.events), ledger, cache });
  const held = { from: ingested.firstRunSince, basis: `the ingest state's first run, ${new Date(ingested.firstRunAt).toISOString()}, over transcripts modified after that time` };
  const { paths: pullPaths, note } = await readMergePathsOfHome({ rowRepo, since });
  const result = aggregate({ events: store.events, pulls, rowRepo, now, since, held, readings, unreadable: [...new Set([...ingested.failed, ...unreadable])], unreadRows, openRows, moves, pullPaths, trackerOf });
  const skipped = skippedInstances > 0 ? [`spare-cycles: ${skippedInstances} unparseable line${skippedInstances === 1 ? "" : "s"} skipped, not read as instances (agent-org#1122)`] : [];
  if (json) skipped.forEach((line) => console.error(line));
  console.log(json ? JSON.stringify(result, null, 2) : renderAggregate(result, { ingestFooter: ["", ...ingestLines(ingested), githubSummary({ github, budget, unread: unreadRows.length }), ...(note ? [note] : []), ...skipped, ...tickHealthFooter(cache, now), NOT_HELD] }));
}

/**
 * The changed paths of the merged pull requests, read from the home checkout's own `origin/main`.
 * @param reading the repository of the rows and the start of the window
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.since the earliest merge time
 */
async function readMergePathsOfHome({ rowRepo, since }: { rowRepo: string; since: number; }) {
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
function wakesPerRowByWeek({ starts, pulls, rowRepo, claims, ledger, cache }: { starts: number[]; pulls: PullRequest[]; rowRepo: string; claims: Map<number, number>; ledger: LedgerEntry[]; cache: string; }) {
  const transcripts = readTranscripts(join(homedir(), ".claude", "projects"), starts[0]);
  const { instances, skipped } = readInstances(cache);
  const claimedAt = new Map([...claims].map(([row, at]) => [row, at as number | null]));
  const readings = new Map(starts.map((start) => [start, measure({ window: { from: start, to: start + WEEK_DAYS * MS_PER_DAY }, pulls, transcripts, ledger, instances, claimedAt, rowRepo }).rows]));
  return { readings, unreadable: transcripts.flatMap((transcript) => (transcript.ok ? [] : [transcript.file])), skippedInstances: skipped };
}

/**
 * What both reports read: the transcripts, the wake ledger and the `gh` call ledgers ingested into the store, the merged pull requests and open rows listed, and what GitHub saw of the merged rows
 * read into the store, within the call budget. `log` receives the budget line before anything is read.
 * The package moves are read before the long reading that can spend the budget, one counted call each. The named subjects are read after the merged reading is in the store, so a subject it read is not read twice. The rows' trackers are read last, one call each, so the events above do not lose the budget to them. Validators are saved after the events are in the store, since a validator is kept only for a reading the store already holds.
 * @param sources what is read: the window, the store, the call budget and the log
 * @param sources.since the earliest time read
 * @param sources.storePath the path of the store
 * @param sources.budget the most gh api calls the run may make
 * @param sources.log where the budget line goes
 */
async function readSources({ since, storePath, budget, log }: { since: number; storePath: string; budget: number; log: (line: string) => void; }) {
  log(budgetLine({ budget }));
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const declaration = homeProjectDeclaration();
  const rowRepo = declaration.tracker[0].repo;
  const cache = stateEntryPath("");
  const now = Date.now();
  const { ledger, store, ingested } = ingestedOf({ since, storePath, rowRepo, cache, now });
  const github = readGithubOf({ declaration, rowRepo, since, now, budget, storePath, store });
  return { rowRepo, cache, now, ledger, store, ingested, pulls: github.pulls, openRows: github.openRows, unreadRows: github.unreadRows, github: github.summary, moves: github.moves, trackerOf: github.trackerOf };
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
function ingestedOf({ since, storePath, rowRepo, cache, now }: { since: number; storePath: string; rowRepo: string; cache: string; now: number; }) {
  const ledger = parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8"));
  const { store, report: ingested } = ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo, storePath, ghLedgers: ghLedgerFiles(), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache), now });
  return { ledger, store, ingested };
}

async function mainMap() {
  const { since, store: storePath, out, budget, filter } = parseMapArgs(process.argv.slice(2));
  const { rowRepo, now, store, pulls, unreadRows, github } = await readSources({ since, storePath, budget, log: console.log });
  writeFileSync(out, buildMap({ events: repriceEvents(store.events), pulls, rowRepo, window: { from: since, to: now }, filter, generatedAt: now }));
  console.log(`wrote ${out}: the merged rows since ${new Date(since).toISOString()}; ${githubSummary({ github, budget, unread: unreadRows.length })}`);
}

/** The first turn after each wake needs the transcripts and the wake ledger and nothing from GitHub, so it makes no `gh` call. */
/**
 * `--html --out <path>`: one page, the swimlane of the row. A number that names several rows (a pull request closing two) writes one page per row, the row's number before the extension, so none overwrites another.
 * @param swimlanes the file to write, the subjects, the time, and the GitHub reading
 * @param swimlanes.out the path to write, with its extension
 * @param swimlanes.subjects the rows or pull request and their events
 * @param swimlanes.now the time of the reading
 * @param swimlanes.github the GitHub calls and events
 * @param swimlanes.github.calls the REST calls made
 * @param swimlanes.github.read the events read
 * @param swimlanes.github.added the events new to the store
 */
export function writeSwimlanes({ out, subjects, now, github }: { out: string; subjects: { title: string; found: TraceEvent[]; }[]; now: number; github: { calls: number; read: number; added: number; }; }) {
  const several = subjects.length > 1;
  for (const subject of subjects) {
    const path = several ? out.replace(/(\.html?)?$/, `-${subject.title.replace(/\W+/g, "-")}$1`) : out;
    writeSwimlane(subject, { path, now, github });
  }
}

function writeSwimlane({ title, found }: { title: string; found: TraceEvent[]; }, { path, now, github }: { path: string; now: number; github: { calls: number; added: number; }; }) {
  writeFileSync(path, swimlane({ events: found, now, title }));
  console.log(`wrote ${path}: the swimlane of ${title}, ${found.length} events; GitHub: ${github.calls} REST calls (gh api), ${github.added} events new to the store`);
}

/**
 * `--ingest`: the store's clock (agent-org#498). Ingest and save the state, print the one-line report, render nothing and call no GitHub: the reading commands decide what is shown, and the
 * publisher's pull-request and row listings are not what keeps the store fresh.
 * A duplicate id is a store that over-counts under any reader that sums its lines, so above zero the run fails, as an unreadable file does. The index records them as it reads new lines, so every run says.
 */
async function mainIngest() {
  const { since, store: storePath } = parseIngestArgs(process.argv.slice(2));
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
 * @param ingest the home and the window of one ingest
 * @param ingest.home the home directory
 * @param ingest.since the earliest modification time read
 * @param ingest.storePath the path of the store
 * @param ingest.rowRepo the repository of the rows, as owner/name
 * @param ingest.ledger the entries of the wake ledger, read from the cache when absent
 * @param ingest.now the time of the run
 * @param ingest.light whether this is a light run
 */
function ingestHome({ home = homedir(), since, storePath, rowRepo, ledger, now = Date.now(), light = false }: { home?: string; since: number; storePath: string; rowRepo: string; ledger?: LedgerEntry[]; now?: number; light?: boolean; }) {
  const cache = stateEntryPath("", { home });
  return ingestTranscripts({
    root: join(home, ".claude", "projects"), codexRoot: join(home, ".codex", "sessions"), since, ledger: ledger ?? parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8")), rowRepo, storePath,
    ghLedgers: ghLedgerFiles(home), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache), servedLogs: [join(cache, "served-by-run")], now, light,
  });
}

/** `--freshness`: the store's newest turn against the clock, read from its tail; exit 1 when it is stale, so a unit or a person can act on the code. */
function mainFreshness() {
  const { store: storePath } = parseIngestArgs(process.argv.slice(2));
  const now = Date.now();
  const reading = storeFreshness({ storePath, now, roots: transcriptRoots(homedir()) });
  console.log(freshnessLine(reading));
  if (reading.stale) process.exitCode = 1;
}

async function mainWakeCache() {
  const { since, until, store: storePath, json } = parseWakeCacheArgs(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const rowRepo = homeProjectDeclaration().tracker[0].repo;
  const now = Date.now();
  const ledger = parseLedger(readFileSync(stateEntryPath("wake-ledger"), "utf8"));
  const { store, report: ingested } = ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo, storePath, now });
  const report = wakeCache({ events: repriceEvents(store.events), window: { from: since, to: until } });
  console.log(json ? JSON.stringify(report, null, 2) : renderWakeCache(report, { footer: ["", ...ingestLines(ingested)] }));
}

/** `--wake-outcomes`: ingest (which settles the outcomes of the wakes whose windows have closed), then print the split of the window's wakes. */
async function mainWakeOutcomes() {
  const { since, until, store: storePath, json } = parseWakeOutcomesArgs(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { store, report: ingested } = ingestHome({ since, storePath, rowRepo: homeProjectDeclaration().tracker[0].repo });
  const split = outcomeSplit({ events: store.events, window: { from: since, to: until } });
  const reader = `reader: outcome and runId of each wake event, set by \`settleWakeOutcomes\` (src/trace/trace.ts) from the \`gh\` ledgers' lines in the store, the turns' command text and tool calls, and the two prompt:session logs; `
    + `${ingested.outcomes?.countedHours ?? 0} UTC hours are counted by the ledger with no shortfall in the store; ${ingested.outcomes?.settled ?? 0} wake outcomes written by this run, ${ingested.outcomes?.pending ?? 0} waiting for a batch (written together once the oldest is ${SETTLE_AFTER_MS / MS_PER_HOUR} hours old)`;
  console.log(json ? JSON.stringify(split, null, 2) : renderOutcomeSplit(split, { footer: ["", reader, ...ingestLines(ingested)] }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await mainOrReportStop();

