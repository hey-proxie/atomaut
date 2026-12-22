/**
 * Split out of `src/trace/trace.ts` so every part stays within 500 lines (max-lines burndown, module 60 declarations).,Moved: AGGREGATE_FLAG, BYTES_PER_KB, COMPACT_STORE_WORD, COST_WORD, DEFAULT_AGGREGATE_WEEKS, DEFAULT_GITHUB_CALLS, DEFAULT_WAKE_CACHE_DAYS, DRY_RUN_FLAG, DUPLICATES_WORD, FRESHNESS_FLAG, GH_MAX_BUFFER, HTML_FLAG, INGEST_FLAG, ISO_WEEK_ONE_DAY, MAP_FLAG, MAX_DUPLICATES_SHOWN, MAX_ISO_WEEK, MergedReading, NOT_MODIFIED, PACE_GAP_MS, RATE_FLOOR, STOP_LABEL, USAGE, WAKE_CACHE_FLAG, WAKE_OUTCOMES_FLAG, WEEK_DAYS, budgetLine, duplicatesReport, fillTrackers, ghApi, githubEventsOfMerged, githubEventsOfNamed, githubSummary, ingestHome, isAggregate, isMap, mainAggregate, mainDuplicates, mainFreshness, mainIngest, meteredGhApi, parseAggregateArgs, parseArgs, parseCompactStoreArgs, parseIngestArgs, parseMergePaths, parseWakeCacheArgs, pendingOf, promptLogFiles, readMergePaths, readMergedPull, readPending, readPull, readSources, readTrackers, readUntilSpent, resolveSubject, runGhApi, runGhApiAnswering, wakesPerRowByWeek. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DEFERRAL_LOG_FILE } from "../deferral-log.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { stateEntryPath } from "../host-config.ts";
import { defaultStore } from "./otel-receiver.ts";
import { rows } from "../plugins/rows.ts";
import {
  measure, mergedRows, parseLedger, readInstances, readTranscripts, rowsClosedBy,
} from "../wakes-per-row.ts";
import { renderAggregate } from "./aggregate.ts";
import { aggregate, weekStart } from "./aggregate-m2.ts";
import { claimsOf, type TrackerClass } from "./aggregate-m1.ts";
import { type ProjectDeclaration } from "../project-config.ts";
import { conditionalReader, readValidators, saveValidators } from "./publish.ts";
import type { Ask, Validators } from "./publish.ts";
import { readGithubEvents } from "./github-events.ts";
import { freshnessLine, storeFreshness, transcriptRoots } from "./freshness.ts";
import { appendToStore, duplicateIds } from "./store.ts";
import type { LedgerEntry, PullRequest } from "../wakes-per-row.ts";
import type { Duplicates, TraceEvent } from "./store.ts";
import { MS_PER_SECOND, ingestTranscripts, tickHealthFooter } from "./trace-m1.ts";
import {
  DEFAULT_SINCE_DAYS, MS_PER_DAY, NOT_HELD, NO_VALIDATORS, PROMPT_LOG_FILES, REST_POOL,
  VALIDATED_READS, askPull, budgetedGh, duplicatesLine, flagsOf, ghLedgerFiles, ingestFailures,
  ingestLines, ingestSummary, isSpent, isUnfinished, nameOf, namedByWakes, openMergeSection,
  parseDuplicatesArgs, pullEventsOf, pullsClosing, readListings, readMoves, readNamed,
  recordPathOf, settledIn, splitHttp, trackerClassOf,
} from "./trace-m2.ts";

export const WEEK_DAYS = 7;

const GH_MAX_BUFFER = 64 * 1024 * 1024;

export const BYTES_PER_KB = 1024;

const AGGREGATE_FLAG = "--aggregate";

export const MAP_FLAG = "--map";

export const HTML_FLAG = "--html";

const USAGE = "usage: trace -- <row-or-pr number> [--since <ISO>] [--store <path>] [--json 1] [--html --out <path>]";

export const WAKE_CACHE_FLAG = "--wake-cache";

export const WAKE_OUTCOMES_FLAG = "--wake-outcomes";

export const INGEST_FLAG = "--ingest";

export const FRESHNESS_FLAG = "--freshness";

export const COMPACT_STORE_WORD = "compact-store";

export const DUPLICATES_WORD = "duplicates";

export const COST_WORD = "cost";

const MAX_DUPLICATES_SHOWN = 20;

const DRY_RUN_FLAG = "--dry-run";

const DEFAULT_WAKE_CACHE_DAYS = 7; // a week of wakes: enough that each standing seat has a hundred or more first turns, and the store holds little older

export const ISO_WEEK_ONE_DAY = 4; // 4 January is always in ISO week 1

export const MAX_ISO_WEEK = 53;

export const DEFAULT_GITHUB_CALLS = 1500; // a third of the REST pool an hour: the pool is the whole org's, and a second run continues where this one stopped

const PACE_GAP_MS = 250; // between two calls: at most 240 a minute, whatever the budget, and far under the 900 points a minute GitHub allows a REST client

const RATE_FLOOR = 500; // `X-Ratelimit-Remaining` this run leaves alone: a tenth of the 5,000 an hour that the org's own sessions draw on too

export const DEFAULT_AGGREGATE_WEEKS = 4; // the weeks before this one that `--aggregate` reads when `--since` is not given

export const isAggregate = (argv: string[]) => argv.includes(AGGREGATE_FLAG);

export const isMap = (argv: string[]) => argv.includes(MAP_FLAG);

const NOT_MODIFIED = /^HTTP\/\S+\s+304\b/;

const STOP_LABEL: Record<string, string> = { floor: "FLOOR", budget: "BUDGET", failure: "GITHUB ERROR" };

export function parseArgs(argv: string[]) {
  const [first, ...given] = argv[0] === "--" ? argv.slice(1) : argv;
  const number = Number(first);
  if (!Number.isInteger(number) || number <= 0) throw new Error(USAGE);
  const rest = given.filter((word) => word !== HTML_FLAG); // `--html` takes no value, so it is taken out before the rest are read as flag/value pairs
  const flags = flagsOf(rest);
  const since = flags.since ? Date.parse(flags.since) : Date.now() - DEFAULT_SINCE_DAYS * MS_PER_DAY;
  if (Number.isNaN(since)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  const html = given.includes(HTML_FLAG);
  if (html && !flags.out) throw new Error(`--html needs --out <path>: the page is written to a file, never to the terminal. ${USAGE}`);
  return { number, since, store: flags.store ?? defaultStore(), json: flags.json === "1", html, out: flags.out };
}

export function mainDuplicates() {
  const { store } = parseDuplicatesArgs(process.argv.slice(2));
  const found = duplicateIds(store);
  for (const line of duplicatesReport(found, store)) console.log(line);
  if (found.ids.size > 0) process.exitCode = 1;
}

/** What `trace duplicates` prints: the line, then each id with the lines it is on, the most first. */
function duplicatesReport(found: Duplicates, store: string): string[] {
  const shown = [...found.ids].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_DUPLICATES_SHOWN);
  return [duplicatesLine(found), `${found.lines} lines, ${found.distinct} distinct ids in ${store}`,
    ...shown.map(([id, lines]) => `  ${id}: ${lines} lines`),
    ...(found.ids.size > shown.length ? [`  ... and ${found.ids.size - shown.length} more`] : []),
    ...(found.ids.size > 0 ? ["`trace compact-store` leaves one line per id; every reader de-duplicates by id until then"] : [])];
}

/** `trace compact-store [--store <path>] [--dry-run]`: any other argument is refused, because a misspelt `--dry-run` would rewrite the store. */
export function parseCompactStoreArgs(argv: string[]) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== COMPACT_STORE_WORD);
  const dryRun = rest.includes(DRY_RUN_FLAG);
  const given = rest.filter((word) => word !== DRY_RUN_FLAG);
  const [flag, value, ...extra] = given;
  const isUnknownArgument = given.length > 0 && (flag !== "--store" || !value || extra.length > 0);
  if (isUnknownArgument) throw new Error(`unknown argument ${given.join(" ")}: trace compact-store [--store <path>] [--dry-run]`);
  return { store: value ?? defaultStore(), dryRun };
}

/**
 * What `number` is about, by `gh api` on the REST pool: when it is a pull request, the rows it closes; when it is a row, itself; and in both cases every pull request
 * that closes one of those rows. A call that fails THROWS: an empty answer from a failed call would print a trace that silently lacks the standing leads' turns.
 * `gh` is `gh api <args>` parsed; a parameter so a test can hand it a fixture.
 */
export function resolveSubject(number: number, rowRepo: string, gh: (args: string[]) => any = ghApi): { rows: number[]; prs: number[]; } {
  const pull = askPull(number, rowRepo, gh);
  const rows = pull ? rowsClosedBy(pull.body ?? "", rowRepo) : [number];
  const prs = new Set(pull ? [number] : []);
  for (const row of rows) for (const found of pullsClosing({ row, rowRepo, gh })) prs.add(found);
  return { rows, prs: [...prs] };
}

export function ghApi(args: string[]) {
  return JSON.parse(runGhApi(args));
}

export async function mainAggregate() {
  const { since, store: storePath, json, budget } = parseAggregateArgs(process.argv.slice(2));
  const log = json ? console.error : console.log; // stdout of a `--json 1` run is the JSON and nothing before it
  const { rowRepo, cache, now, ledger, store, ingested, pulls, openRows, unreadRows, github, moves, trackerOf } = await readSources({ since, storePath, budget, log });
  const starts = Array.from({ length: Math.floor((weekStart(now) - since) / (WEEK_DAYS * MS_PER_DAY)) + 1 }, (_, week) => since + week * WEEK_DAYS * MS_PER_DAY);
  const { readings, unreadable, skippedInstances } = wakesPerRowByWeek({ starts, pulls, rowRepo, claims: claimsOf(store.events), ledger, cache });
  const held = { from: ingested.firstRunSince, basis: `the ingest state's first run, ${new Date(ingested.firstRunAt).toISOString()}, over transcripts modified after that time` };
  const { HOME_CHECKOUT } = await import("../project-config.ts");
  const { paths: pullPaths, note } = readMergePaths({ checkout: HOME_CHECKOUT, rowRepo, since });
  const result = aggregate({ events: store.events, pulls, rowRepo, now, since, held, readings, unreadable: [...new Set([...ingested.failed, ...unreadable])], unreadRows, openRows, moves, pullPaths, trackerOf });
  // A skipped spare-cycles line is named, never silently dropped (agent-org#1122): the aggregate still posts, and says what it did not read.
  const skipped = skippedInstances > 0 ? [`spare-cycles: ${skippedInstances} unparseable line${skippedInstances === 1 ? "" : "s"} skipped, not read as instances (agent-org#1122)`] : [];
  if (json) skipped.forEach((line) => console.error(line)); // stdout of a `--json 1` run is the JSON and nothing before it
  console.log(json ? JSON.stringify(result, null, 2) : renderAggregate(result, { ingestFooter: ["", ...ingestLines(ingested), githubSummary({ github, budget, unread: unreadRows.length }), ...(note ? [note] : []), ...skipped, ...tickHealthFooter(cache, now), NOT_HELD] }));
}

/** wakes-per-row's reading of each week, from the same pulls, so its counts are the ones the aggregate compares its own with. */
function wakesPerRowByWeek({ starts, pulls, rowRepo, claims, ledger, cache }: { starts: number[]; pulls: PullRequest[]; rowRepo: string; claims: Map<number, number>; ledger: LedgerEntry[]; cache: string; }) {
  const transcripts = readTranscripts(join(homedir(), ".claude", "projects"), starts[0]);
  const { instances, skipped } = readInstances(cache);
  const claimedAt = new Map([...claims].map(([row, at]) => [row, at as number | null]));
  const readings = new Map(starts.map((start) => [start, measure({ window: { from: start, to: start + WEEK_DAYS * MS_PER_DAY }, pulls, transcripts, ledger, instances, claimedAt, rowRepo }).rows]));
  return { readings, unreadable: transcripts.flatMap((transcript) => (transcript.ok ? [] : [transcript.file])), skippedInstances: skipped };
}

/**
 * `trace -- --aggregate [--since <ISO>] [--calls <n>] [--store <path>] [--json 1]`: the weekly token-efficiency report. `--since` is rounded down to its Monday 00:00 UTC, so the first week is a
 * whole one; without it the report starts four weeks before the current one.
 */
export function parseAggregateArgs(argv: string[]) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== AGGREGATE_FLAG);
  const flags = flagsOf(rest);
  const requested = flags.since ? Date.parse(flags.since) : weekStart(Date.now()) - DEFAULT_AGGREGATE_WEEKS * WEEK_DAYS * MS_PER_DAY;
  if (Number.isNaN(requested)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  const budget = flags.calls === undefined ? DEFAULT_GITHUB_CALLS : Number(flags.calls);
  if (!Number.isInteger(budget) || budget < 0) throw new Error(`--calls must be a whole number of gh api calls (got ${flags.calls})`);
  return { since: weekStart(requested), store: flags.store ?? defaultStore(), json: flags.json === "1", budget };
}

/**
 * The paths of every pull request merged into the primary repository since `since`, read from the checkout's own `origin/main` (as last fetched, no `gh` call). `note` says why none was read.
 */
export function readMergePaths({ checkout, rowRepo, since }: { checkout: string; rowRepo: string; since: number; }): { paths: Map<string, string[]>; note: string | null; } {
  try {
    const text = execFileSync("git", ["-C", checkout, "log", "origin/main", "--first-parent", "-m", `--since=${new Date(since).toISOString()}`, "--format=@@%x09%H%x09%s", "--name-only"], { encoding: "utf8", maxBuffer: GH_MAX_BUFFER, stdio: ["ignore", "pipe", "pipe"], env: sandboxGitEnv() });
    return { paths: parseMergePaths(text, rowRepo), note: null };
  } catch (error) {
    return { paths: new Map(), note: `changed paths not read, so no row before a move is placed on a package: git -C ${checkout} log origin/main failed (${(error as Error).message.split("\n")[0]})` };
  }
}

/**
 * The paths each merged pull request changed, from `git log --first-parent -m --name-only` text (the merge commit's difference from its first parent, which is the pull request's own change; a squash
 * commit's own). A commit whose subject names no pull request is not one's and is left out. Keys are `<repo>#<number>`, as the aggregate looks them up.
 * A commit that appears in more than one section (`-m` without `--first-parent` repeats a merge commit once per parent, the first parent's first) keeps its FIRST section: a later parent's diff
 * is not the pull request's change and must not replace it.
 * `text` is the output of `git log --format=@@%x09%H%x09%s`.
 */
export function parseMergePaths(text: string, rowRepo: string): Map<string, string[]> {
  const paths: Map<string, string[]> = new Map();
  const seen = new Set<string>();
  let current: string[] | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("@@\t")) current = openMergeSection(line, { rowRepo, seen, paths });
    else if (line.trim() && current) current.push(line.trim());
  }
  return paths;
}

/**
 * What both reports read: the transcripts, the wake ledger and the `gh` call ledgers ingested into the store, the merged pull requests and open rows listed, and what GitHub saw of the merged rows
 * read into the store, within the call budget. `log` receives the budget line before anything is read.
 */
export async function readSources({ since, storePath, budget, log }: { since: number; storePath: string; budget: number; log: (line: string) => void; }) {
  log(budgetLine({ budget }));
  const { homeProjectDeclaration } = await import("../project-config.ts");
  const declaration = homeProjectDeclaration();
  const rowRepo = declaration.tracker[0].repo;
  const cache = stateEntryPath("");
  const now = Date.now();
  const ledger = parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8"));
  const { store, report: ingested } = ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo, storePath, ghLedgers: ghLedgerFiles(), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache), now });
  const validatorsDir = dirname(storePath);
  const heldValidators = readValidators(validatorsDir);
  const metered = meteredGhApi({ held: heldValidators, now });
  const gh = budgetedGh({ gh: metered, budget, floor: RATE_FLOOR, gapMs: PACE_GAP_MS });
  const { pulls, openRows } = readListings({ repos: declaration.code.map((code) => code.repo), rowRepo, window: { from: since, to: now }, gh, budget });
  const moves = readMoves({ rowRepo, code: declaration.code, gh }); // one counted call for each package that moved, BEFORE the long reading that can spend the budget: when its row closed
  const { events: seen, unreadRows } = githubEventsOfMerged({ pulls, rowRepo, held: store.events, gh });
  const addedOfMerged = appendToStore(store, seen).added;
  const named = githubEventsOfNamed({ held: store.events, since, rowRepo, gh, validators: metered.validators }); // after the merged reading is in the store: a subject it read is not read twice
  const addedOfNamed = appendToStore(store, named.events).added;
  const trackerOf = readTrackers({ rows: mergedRows(pulls, { from: since, to: now }, rowRepo).map((entry) => entry.row), rowRepo, declaration, gh }); // last: one call a row, and the events above must not lose the budget to it
  saveValidators({ out: validatorsDir, held: heldValidators, now }); // AFTER the events are in the store: a validator is kept only for a reading the store already holds
  const github = { calls: gh.calls, read: seen.length + named.events.length, added: addedOfMerged + addedOfNamed, remaining: { first: metered.first?.remaining ?? null, last: metered.rate?.remaining ?? null }, stopped: gh.stopped, named: { unread: named.unread.length, failed: named.failed } };
  return { rowRepo, cache, now, ledger, store, ingested, pulls, openRows, unreadRows, github, moves, trackerOf };
}

/**
 * Each merged row's tracker by its Region, as `row-file` files a row (`rowTracker`): one counted read of each row's body, until the budget is spent. A row the budget cut
 * is not in the map, and its week is PARTIAL. A Region that is missing or unreadable is `unclassified`, never read as org by default.
 */
function readTrackers(asked: { rows: number[]; rowRepo: string; declaration: ProjectDeclaration; gh: (args: string[]) => any; }): Map<number, TrackerClass> {
  const trackerOf = new Map<number, TrackerClass>();
  fillTrackers(trackerOf, asked);
  return trackerOf;
}

function fillTrackers(trackerOf: Map<number, TrackerClass>, { rows, rowRepo, declaration, gh }: Parameters<typeof readTrackers>[0]) {
  try {
    for (const row of rows) trackerOf.set(row, trackerClassOf(gh([`repos/${rowRepo}/issues/${row}`]).body, declaration));
  } catch (error) {
    if (!isSpent(error)) throw error;
  }
}

/**
 * `gh api` that also remembers the rate-limit headers of the last reply (`.rate`) and of the first (`.first`), so a run can pace itself, stop at a floor, and say what it spent.
 * A read in VALIDATED_READS sends the ETag it was last given (`held`, the kept validators: see `publish.ts`) and answers a 304 from the body kept with it, which costs no point of the pool. THE `-H` COMES
 * FIRST on that call because the `gh` ledger keeps the first two words of a command (`api -H`), which is how the conditional reads are counted apart from the others (`api -i`). `validators.unchanged(path)` says
 * whether this run got a 304 for it; `validators.forget(path)` drops a validator whose subject was not read to the end, so the next run asks for it whole.
 * `run` is a parameter so a test can hand it a fixture.
 */
export function meteredGhApi({ held = new Map(), now = Date.now(), run = runGhApiAnswering }: { held?: Validators; now?: number; run?: (args: string[]) => string; } = {}): ((args: string[]) => any) & { rate: { remaining: number; resource: string | null; } | null; first: { remaining: number; resource: string | null; } | null; validators: { unchanged: (path: string) => boolean; forget: (path: string) => void; }; } {
  const answered304: Set<string> = new Set();
  const remember = (rate: { remaining: number; resource: string | null; } | null) => {
    metered.rate = rate;
    metered.first ??= rate;
  };
  const ask: Ask = (path, etag) => {
    const text = run([...(etag === null ? [] : ["-H", `If-None-Match: ${etag}`]), "-i", path]);
    const { rate, body } = splitHttp(text);
    remember(rate);
    if (NOT_MODIFIED.test(text)) {
      answered304.add(path);
      return { status: 304, etag, body: null };
    }
    return { status: 200, etag: /^etag:\s*(.+?)\s*$/im.exec(text.split(/\r?\n\r?\n/)[0])?.[1] ?? null, body: JSON.parse(body) };
  };
  const reader = conditionalReader({ held, ask, now });
  const metered = Object.assign((args: string[]) => {
    if (args.length === 1 && VALIDATED_READS.some((pattern) => pattern.test(args[0]))) return reader.read(args[0], (body) => body);
    const { rate, body } = splitHttp(run(["-i", ...args]));
    remember(rate);
    return JSON.parse(body);
  }, { rate: null as { remaining: number; resource: string | null; } | null, first: null as { remaining: number; resource: string | null; } | null, validators: { unchanged: (path: string) => answered304.has(path), forget: (path: string) => { held.delete(path); } } });
  return metered;
}

/** `gh api`, whose exit code is 1 on a 304 as on a failure: the status line is what says which, so a 304 comes back as text and any other failure is thrown as it came. */
function runGhApiAnswering(args: string[]) {
  try {
    return runGhApi(args);
  } catch (error) {
    if (NOT_MODIFIED.test(String((error as { stdout?: string }).stdout ?? ""))) return (error as { stdout: string }).stdout;
    throw error;
  }
}

function runGhApi(args: string[]) {
  return rows().apiTextOf({ args, run: rows().runnerWith({ maxBuffer: GH_MAX_BUFFER, echo: false }) });
}

/**
 * What the aggregate reads of GitHub: for the merged rows, their own events (the claim, which gives the wall-clock) and those of the pull requests that closed them. OLDEST MERGE
 * FIRST, and it STOPS when `gh` (budgeted: see `budgetedGh`) refuses a call: a backfill of three weeks is about nine thousand REST calls, and the pool is the whole org's. A merged pull
 * request and a closed row do not change, so what the store already holds of one is not read again: a second run continues where the first stopped. What was not read is
 * returned, so a week that depends on it is marked PARTIAL.
 */
export function githubEventsOfMerged({ pulls, rowRepo, held, gh }: { pulls: PullRequest[]; rowRepo: string; held: TraceEvent[]; gh: (args: string[]) => any; }) {
  const merged = new Set(held.filter((event) => event.kind === "merged" && event.pr !== null).map((event) => `${event.repo ?? "primary"}#${event.pr}`));
  const closed = new Set(held.filter((event) => event.kind === "closed" && event.row !== null).map((event) => event.row));
  const events: TraceEvent[] = [];
  const unreadRows: number[] = [];
  const reading: MergedReading = { merged, closed, rowRepo, gh, events, unreadRows, stopped: false };
  for (const pull of [...pulls].sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt))) readMergedPull(pull, reading);
  return { events, unreadRows };
}

type MergedReading = { merged: Set<string>; closed: Set<number | null>; rowRepo: string; gh: (args: string[]) => any; events: TraceEvent[]; unreadRows: number[]; stopped: boolean; };

function readMergedPull(pull: PullRequest, reading: MergedReading) {
  const closes = rowsClosedBy(pull.body ?? "", reading.rowRepo);
  const pending = pendingOf(pull, closes, reading);
  const left = reading.stopped ? pending : readUntilSpent(pull, pending, reading);
  if (isUnfinished(left)) reading.unreadRows.push(...closes);
}

function pendingOf(pull: PullRequest, closes: number[], { merged, closed, rowRepo }: MergedReading) {
  return { pull: !merged.has(`${pull.repo === rowRepo ? "primary" : pull.repo.split("/")[1]}#${pull.number}`), rows: closes.filter((row) => !closed.has(row)) };
}

function readUntilSpent(pull: PullRequest, pending: { pull: boolean; rows: number[]; }, reading: MergedReading) {
  const read = readPull({ pull, pending, rowRepo: reading.rowRepo, gh: reading.gh });
  reading.events.push(...read.events);
  Object.assign(reading, { stopped: isUnfinished(read.left) });
  return read.left;
}

/**
 * Read what `pending` names of one pull request and the rows it closes, until the budget is spent. A subject whose reading the budget cut off is NOT stored (its events come back only
 * from a whole reading); what finished before it is. Returns what is still pending, which is non-empty only when the budget stopped it.
 */
function readPull(asked: { pull: PullRequest; pending: { pull: boolean; rows: number[]; }; rowRepo: string; gh: (args: string[]) => any; }) {
  const events: TraceEvent[] = [];
  const left = { ...asked.pending };
  readPending(asked, { events, left });
  return { events, left };
}

function readPending({ pull, rowRepo, gh }: Parameters<typeof readPull>[0], { events, left }: { events: TraceEvent[]; left: { pull: boolean; rows: number[]; }; }) {
  try {
    if (left.pull) {
      events.push(...pullEventsOf({ pull, rowRepo, gh }));
      Object.assign(left, { pull: false });
    }
    if (left.rows.length > 0) {
      events.push(...readGithubEvents({ rows: left.rows, prs: [], repo: rowRepo, gh }));
      Object.assign(left, { rows: [] });
    }
  } catch (error) {
    if (!isSpent(error)) throw error;
  }
}

/**
 * What the aggregate reads of GitHub for the subjects the window's WAKES name: a repeat is `after a change` or `unchanged` only from the store's record of its row or pull request, and
 * `githubEventsOfMerged` reads only the merged ones, so a wake naming a row that is open, closed another way or closed in an earlier week had no record to read (349 of the 599 repeats of the
 * week of 2026-09-28, #3688). `held` is the store AFTER the merged reading was added to it: a subject it settles (see `settledIn`) is not read again, an OPEN one is read on every run because
 * its record grows. Oldest naming first, within the same budget, and it STOPS when `gh` refuses a call; what it did not reach is returned by name and stays `unexplained`, as does a key that names
 * none. A subject that cannot be read for another reason (a number GitHub does not know) is returned as `failed` with the message and the next one is tried: one key must not cost the week.
 */
export function githubEventsOfNamed({ held, since, rowRepo, gh, validators = NO_VALIDATORS }: { held: TraceEvent[]; since: number; rowRepo: string; gh: ReturnType<typeof budgetedGh>; validators?: typeof NO_VALIDATORS; }) {
  const settled = settledIn(held);
  const filedRows = new Set(held.flatMap((event) => (event.source === "github" && event.kind === "filed" && typeof event.row === "number" ? [event.row] : [])));
  const events: TraceEvent[] = [];
  const unread: string[] = [];
  const failed: { subject: string; message: string; }[] = [];
  namedByWakes(held, since).filter((named) => !settled.has(nameOf(named))).forEach((subject) => {
    try {
      if (gh.stopped) { unread.push(nameOf(subject)); return; }
      events.push(...readNamed({ subject, rowRepo, gh, filedRows, validators }));
    } catch (error) {
      validators.forget(recordPathOf({ subject, rowRepo })); // read to the end or not at all: a validator kept for a half-read row would let the next run take it as read
      if (isSpent(error)) unread.push(nameOf(subject));
      else failed.push({ subject: nameOf(subject), message: String((error as Error).message) });
    }
  });
  return { events, unread, failed };
}

/**
 * What a run says BEFORE its first call: the most it may spend, the pool it spends, how it paces itself and where it stops. Said first so that a person who started it knows what it will cost
 * without waiting for the end, which is where this used to be said.
 */
export function budgetLine({ budget, floor = RATE_FLOOR, gapMs = PACE_GAP_MS }: { budget: number; floor?: number; gapMs?: number; }) {
  const longest = Math.ceil((budget * gapMs) / MS_PER_SECOND);
  return `GitHub budget: at most ${budget} gh api calls, all on the REST "${REST_POOL}" pool (X-Ratelimit-Resource, checked on every reply; the search API is never called), at least ${gapMs} ms apart (${longest} s if all are spent), and it stops, saying so, when X-Ratelimit-Remaining falls under ${floor}`;
}

/**
 * What the GitHub reading cost and how it ended, for the footer. A stop is NAMED, because a run that stopped at the floor has not read the weeks it left PARTIAL.
 * `github.named`, when the run read the subjects the wakes name (`githubEventsOfNamed`), adds how many of them it did not reach and which it could not read: their repeats stay `unexplained`.
 */
export function githubSummary({ github, budget, unread }: { github: { calls: number; read: number; added: number; remaining: { first: number | null; last: number | null; }; stopped: { reason: string; message: string; } | null; named?: { unread: number; failed: { subject: string; message: string; }[]; }; }; budget: number; unread: number; }) {
  const { first, last } = github.remaining;
  const stop = github.stopped ? `; STOPPED AT THE ${STOP_LABEL[github.stopped.reason] ?? github.stopped.reason.toUpperCase()}: ${github.stopped.message}` : "";
  const { named } = github;
  const wakes = named ? `; subjects the wakes name, not yet read: ${named.unread}${named.failed.map(({ subject, message }) => `; could not read ${subject}: ${message}`).join("")}` : "";
  return `GitHub: ${github.calls} REST calls (gh api, pool ${REST_POOL}, budget ${budget}); X-Ratelimit-Remaining ${first ?? "unread"} at the first reply, ${last ?? "unread"} at the last; ${github.read} events read, ${github.added} new to the store; rows whose GitHub events are not yet read: ${unread}${wakes}${stop}`;
}

/**
 * `--ingest`: the store's clock (agent-org#498). Ingest and save the state, print the one-line report, render nothing and call no GitHub: the reading commands decide what is shown, and the
 * publisher's pull-request and row listings are not what keeps the store fresh.
 */
export async function mainIngest() {
  const { since, store: storePath } = parseIngestArgs(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project-config.ts");
  const { report } = ingestHome({ since, storePath, rowRepo: homeProjectDeclaration().tracker[0].repo, light: true });
  for (const line of ingestSummary(report)) console.log(line);
  // A duplicate id is a store that over-counts under any reader that sums its lines (a11ign/a11ign#4437, `metrics-integrity`): above zero it fails the run, as an unreadable file does.
  // The scan reads the whole store (14 s of a 157 s run on 2026-12-05), so it runs on the hourly run that re-keys and rewrites (A11-514); the other runs only append new ids.
  const duplicates = report.rekeyed ? duplicateIds(storePath) : null;
  console.log(duplicates ? duplicatesLine(duplicates) : "duplicate ids: not checked (checked on the hourly re-keying run)");
  if (ingestFailures(report).length > 0 || (duplicates?.ids.size ?? 0) > 0) process.exitCode = 1;
}

/**
 * THE INGEST OF A HOST'S HOME as `--ingest` runs it: the transcripts of Claude Code and Codex, the wake ledger, the `gh` call ledgers and the deferral log, with the same roots and ledgers
 * `trace -- <row>` and `--aggregate` name, so the store a clock-driven `--ingest` fills is the store a reading command would have filled. It reaches no GitHub.
 */
export function ingestHome({ home = homedir(), since, storePath, rowRepo, ledger, now = Date.now(), light = false }: { home?: string; since: number; storePath: string; rowRepo: string; ledger?: LedgerEntry[]; now?: number; light?: boolean; }) {
  const cache = stateEntryPath("", { home });
  return ingestTranscripts({
    root: join(home, ".claude", "projects"), codexRoot: join(home, ".codex", "sessions"), since, ledger: ledger ?? parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8")), rowRepo, storePath,
    ghLedgers: ghLedgerFiles(home), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache), servedLogs: [join(cache, "served-by-run")], now, light,
  });
}

export const promptLogFiles = (cache: string) => PROMPT_LOG_FILES.map((file) => join(cache, file));

/** `--freshness`: the store's newest turn against the clock, read from its tail; exit 1 when it is stale, so a unit or a person can act on the code. */
export function mainFreshness() {
  const { store: storePath } = parseIngestArgs(process.argv.slice(2));
  const now = Date.now();
  const reading = storeFreshness({ storePath, now, roots: transcriptRoots(homedir()) });
  console.log(freshnessLine(reading));
  if (reading.stale) process.exitCode = 1;
}

/**
 * `trace -- --ingest [--since <ISO>] [--store <path>]` and `trace -- --freshness [--store <path>]` (agent-org#498). `--since` is the window of transcripts looked at, as in the other
 * modes (the last three days); a transcript the state has already read costs a `stat`, so it is not what the run costs.
 */
function parseIngestArgs(argv: string[], now: number = Date.now()) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== INGEST_FLAG && word !== FRESHNESS_FLAG);
  const flags = flagsOf(rest);
  const since = flags.since ? Date.parse(flags.since) : now - DEFAULT_SINCE_DAYS * MS_PER_DAY;
  if (Number.isNaN(since)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  return { since, store: flags.store ?? defaultStore() };
}

/**
 * `trace -- --wake-cache [--since <ISO>] [--until <ISO>] [--store <path>] [--json 1]`: the cache write of the first turn after each wake, per seat (#3563). `--since` is the start of the window and
 * is NOT rounded to a Monday; without it the window is the last seven days. `--until` ends it (default: now), so a before and an after of a change are two runs of one instrument.
 */
export function parseWakeCacheArgs(argv: string[], now: number = Date.now()) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== WAKE_CACHE_FLAG);
  const flags = flagsOf(rest);
  const since = flags.since ? Date.parse(flags.since) : now - DEFAULT_WAKE_CACHE_DAYS * MS_PER_DAY;
  if (Number.isNaN(since)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  const until = flags.until ? Date.parse(flags.until) : now;
  if (Number.isNaN(until)) throw new Error(`--until must be an ISO time (got ${flags.until})`);
  return { since, until, store: flags.store ?? defaultStore(), json: flags.json === "1" };
}
