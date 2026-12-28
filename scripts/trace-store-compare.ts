/**
 * `node scripts/trace-store-compare.ts --before <checkout> --after <checkout> --store <events.ndjson>` (HEY-403): runs each checkout's ingest over its own copy of the store and one shared snapshot of
 * the transcripts, ledgers and logs, with the same `now`, and says whether both leave the same events, the same `trace cost` output and the same duplicates, with what each run took.
 * It never writes beside the live store: everything is copied into a temporary folder, which is removed at the end. It needs free disk of about 4 times the store.
 * Exit 0 when the three are the same and the `after` side is within both targets, else 1.
 *
 * `--cache <dir>` is the directory of the wake ledger and the prompt logs (by default two above the store), `--home <dir>` the home the transcripts and `gh` ledgers are read from, `--work <dir>` where the
 * temporary folder is made, and `--repo <owner/name>` the rows' repository, by default the one the home project declares.
 *
 * @module
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, copyFileSync, cpSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { compareCodeUnits } from "../src/lib/code-unit-order.ts";
import type { Answer, Comparison, Figures, FileReader, Found, Inputs, Live, Mode, Request, Run, Side, Snapshot, SnapshotSettings, TranscriptFolder } from "./trace-store-compare.types.ts";

const MS_PER_DAY = 86_400_000;
const DAYS_INGESTED = 7;
const MS_PER_SECOND = 1000;
const MICROS_PER_SECOND = 1_000_000;
const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;
const MEMORY_TARGET_MB = BYTES_PER_KB;
const WALL_TARGET_SECONDS = 30;
const OUTPUT_LIMIT_BYTES = 256 * BYTES_PER_MB;
const SHOWN_DIFFERENCES = 5;
const PLANTED_IDS = 3;
const NEWLINE = 0x0a;
/** The heap the old code needs to hold a whole store; the new code runs on Node's own, as its unit does. */
const BEFORE_HEAP = "--max-old-space-size=8192";
const USAGE = "usage: trace-store-compare.ts --before <checkout> --after <checkout> --store <events.ndjson> [--home <dir>] [--cache <dir>] [--work <dir>] [--repo <owner/name>]";


const NO_DUPLICATES: Found = { duplicates: [], extra: 0 };

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { before: { type: "string" }, after: { type: "string" }, store: { type: "string" }, home: { type: "string" }, cache: { type: "string" }, work: { type: "string" }, repo: { type: "string" }, child: { type: "string" } } });
  if (values.child !== undefined) {
    const request = JSON.parse(values.child) as Request;
    return void console.log(JSON.stringify(await inChild(request)));
  }
  const asked = comparisonOf(values);
  process.exitCode = (await inWorkFolder(asked)) ? 0 : 1;
}

/** The run `request` asks for, in this process, with what it took. */
async function inChild(request: Request): Promise<Answer> {
  const written = bytesWritten();
  const cpu = process.cpuUsage();
  const start = performance.now();
  const found = request.action === "index" ? await buildIndex(request) : await runIngest(request);
  const used = process.cpuUsage(cpu);
  return {
    wall: (performance.now() - start) / MS_PER_SECOND, cpu: (used.user + used.system) / MICROS_PER_SECOND, peakMb: process.resourceUsage().maxRSS / BYTES_PER_KB,
    writtenMb: (bytesWritten() - written) / BYTES_PER_MB, ...found,
  };
}

/** The bytes this process has handed to `write`, or 0 where `/proc` is absent. */
function bytesWritten(): number {
  if (!existsSync("/proc/self/io")) return 0;
  return Number(/^wchar: (\d+)$/m.exec(readFileSync("/proc/self/io", "utf8"))?.[1] ?? 0);
}

async function buildIndex({ checkout, storePath }: Request): Promise<Found> {
  const { openTraceIndex } = await moduleOf(checkout, "src/trace/store.ts");
  openTraceIndex(storePath).close();
  return NO_DUPLICATES;
}

function moduleOf(checkout: string, path: string) {
  return import(pathToFileURL(join(checkout, path)).href);
}

/**
 * The ingest as the clock's `--ingest` runs it, with the duplicate check that checkout makes: on an hourly run before the index, on every run after.
 * @param request the `checkout` to run, the `storePath` to run it over, the `inputs` it reads and the `now` it runs at
 * @param request.checkout the checkout whose ingest runs
 * @param request.storePath the copy of the store
 * @param request.inputs the snapshot it reads
 * @param request.now the time of the run
 */
async function runIngest({ checkout, storePath, inputs, now }: Request): Promise<Found> {
  const { ingestTranscripts } = await moduleOf(checkout, "src/trace/trace.ts");
  const { parseLedger } = await moduleOf(checkout, "src/readings/wakes-per-row.ts");
  const { ledgerFile, ...rest } = inputs;
  const ledger = existsSync(ledgerFile) ? parseLedger(readFileSync(ledgerFile, "utf8")) : [];
  const run = ingestTranscripts({ ...rest, ledger, storePath, now, light: true });
  const found = run.duplicates ?? (run.report.rekeyed ? await duplicatesIn(checkout, storePath) : null);
  return found ? { duplicates: [...found.ids] as [string, number][], extra: found.extra as number } : NO_DUPLICATES;
}

/**
 * The duplicate ids the store at `storePath` holds, as the checkout's own store module finds them.
 * @param checkout the checkout whose store module is used
 * @param storePath the store that is read
 */
async function duplicatesIn(checkout: string, storePath: string) {
  const { duplicateIds } = await moduleOf(checkout, "src/trace/store.ts");
  return duplicateIds(storePath);
}

function comparisonOf(values: Record<string, string | undefined>) {
  const { before, after, store, home = homedir(), cache, work = join(homedir(), ".cache"), repo } = values;
  if (!before || !after || !store) throw new Error(USAGE);
  const storePath = resolve(store);
  const live = { store: storePath, home: resolve(home), cache: resolve(cache ?? dirname(dirname(storePath))) };
  return { live, checkouts: { before: resolve(before), after: resolve(after) }, parent: resolve(work), repo };
}

async function inWorkFolder(asked: ReturnType<typeof comparisonOf>): Promise<boolean> {
  const work = workFolderIn(asked.parent);
  try {
    return await compare(await prepared(asked, work));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function workFolderIn(parent: string): string {
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(join(parent, "trace-store-compare-"));
}

async function prepared({ live, checkouts, repo }: ReturnType<typeof comparisonOf>, work: string): Promise<Comparison> {
  const now = Date.now();
  const taken: Snapshot = { into: join(work, "snapshot"), moved: [] };
  const rowRepository = repo ?? (await declaredRepository(checkouts.after));
  const inputs = snapshot(taken, live, { since: now - DAYS_INGESTED * MS_PER_DAY, rowRepo: rowRepository });
  return { live, checkouts, work, inputs, moved: taken.moved, now };
}

/** The repository the home project of `checkout` declares its rows in. */
async function declaredRepository(checkout: string): Promise<string> {
  const { homeProjectDeclaration } = await moduleOf(checkout, "src/project/project-config.ts");
  return homeProjectDeclaration().tracker[0].repo;
}

/** One snapshot, into `taken`, of everything both sides read of `live`; `rest` is the part of the inputs that is no file. */
function snapshot(taken: Snapshot, live: Live, rest: SnapshotSettings): Inputs {
  const cached = (name: string) => take(taken, join(live.cache, name), join(taken.into, "cache", name));
  return {
    root: takeTranscripts(taken, join(live.home, ".claude", "projects"), { name: "projects", since: rest.since }),
    codexRoot: takeTranscripts(taken, join(live.home, ".codex", "sessions"), { name: "sessions", since: rest.since }),
    ghLedgers: takeGhLedgers(taken, live.home), ledgerFile: cached("wake-ledger"), deferralLogs: [cached("wake-deferral-log")],
    promptLogs: ["prompt-session-direct", "prompt-session-handoffs"].map(cached), servedLogs: [cached("served-by-run")], ...rest,
  };
}

/** Copies `from` to `to`, when it is there, and remembers in `moved` where it went. */
function take({ moved }: Snapshot, from: string, to: string): string {
  mkdirSync(dirname(to), { recursive: true });
  moved.push([from, to]);
  if (existsSync(from)) cpSync(from, to, { preserveTimestamps: true });
  return to;
}

function takeTranscripts(taken: Snapshot, from: string, { name, since }: TranscriptFolder): string {
  const to = join(taken.into, name);
  mkdirSync(to, { recursive: true });
  for (const file of filesUnder(from)) if (file.endsWith(".jsonl") && statSync(file).mtimeMs >= since) take(taken, file, join(to, file.slice(from.length + 1)));
  return to;
}

function filesUnder(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, encoding: "utf8" }).map((name) => join(directory, name)).filter((path) => statSync(path).isFile());
}

function takeGhLedgers(taken: Snapshot, home: string): string[] {
  return ["workers/gh", "leads/gh", ".config/gh"].map((directory, account) => {
    const [ledger, rollup] = ["gh-calls.tsv", "gh-calls.tsv.hourly"].map((name) => take(taken, join(home, directory, name), join(taken.into, "gh", String(account), name)));
    return rollup && ledger;
  });
}

async function compare(comparison: Comparison): Promise<boolean> {
  const light = lightRuns(comparison);
  const before = runSide(comparison, "before", "hourly");
  const after = runSide(comparison, "after", "hourly");
  const events = await sameEvents(comparison, before, after);
  const isReport = sameReport(comparison, before, after);
  const isDuplicates = samePlanted(comparison, before, after);
  return events && isReport && isDuplicates && withinTargets(light) && withinTargets(after.answer);
}

/** The light run of each side of `comparison`, its copy removed once measured; returns what the `after` side took. */
function lightRuns(comparison: Comparison): Answer {
  const [before, after = before] = (["before", "after"] as const).map((side) => {
    const run = runSide(comparison, side, "light");
    rmSync(dirname(run.store), { recursive: true, force: true });
    return run.answer;
  });
  return after;
}

function runSide(comparison: Comparison, side: Side, mode: Mode): Run {
  const { checkouts, inputs, now } = comparison;
  const store = copyStore(comparison, `${side}-${mode}`, mode);
  const request = { checkout: checkouts[side], storePath: store, inputs, now };
  if (side === "after") console.log(figuresLine(`after ${mode}: index`, child(side, { ...request, action: "index" })));
  const answer = child(side, { ...request, action: "ingest" });
  console.log(figuresLine(`${side} ${mode}`, answer));
  return { store, answer };
}

/** A copy of the `live` store and its state, under `name` in `work`, for one run at `now`: the state's file names are the `moved` ones, in the snapshot, and its hourly clock is set for `mode`. */
function copyStore({ live, work, moved, now }: Comparison, name: string, mode: Mode): string {
  const store = join(work, name, "events.ndjson");
  mkdirSync(dirname(store), { recursive: true });
  const state = existsSync(stateOf(live.store)) ? JSON.parse(readFileSync(stateOf(live.store), "utf8")) : null;
  copyFileSync(live.store, store);
  endAtALine(store);
  if (state !== null) {
    const files = renamed(state.files, new Map(moved));
    writeFileSync(stateOf(store), JSON.stringify({ ...state, files, lastRekeyAt: mode === "hourly" ? 0 : now }));
  }
  return store;
}

function stateOf(store: string): string {
  return `${store}.ingest-state.json`;
}

/** Cuts off what a writer had only half appended when the `store` was copied. */
function endAtALine(store: string): void {
  const fd = openSync(store, "r");
  const byte = Buffer.alloc(1);
  let size = fstatSync(fd).size;
  while (size > 0 && readSync(fd, byte, 0, 1, size - 1) === 1 && byte[0] !== NEWLINE) size -= 1;
  closeSync(fd);
  truncateSync(store, size);
}

function renamed(files: Record<string, unknown>, names: Map<string, string>) {
  return Object.fromEntries(Object.entries(files).map(([file, entry]) => [names.get(file) ?? file, entry]));
}

function child(side: Side, request: Request): Answer {
  const flags = side === "before" ? [BEFORE_HEAP] : [];
  const out = execFileSync(process.execPath, [...flags, fileURLToPath(import.meta.url), "--child", JSON.stringify(request)], { encoding: "utf8", maxBuffer: OUTPUT_LIMIT_BYTES, stdio: ["ignore", "pipe", "inherit"] });
  return JSON.parse(out.trim().split("\n").at(-1) as string) as Answer;
}

function figuresLine(name: string, { wall, cpu, peakMb, writtenMb }: Figures): string {
  return `${name.padEnd(22)} wall ${wall.toFixed(1)} s, CPU ${cpu.toFixed(1)} s, peak ${Math.round(peakMb)} MB, written ${writtenMb.toFixed(1)} MB`;
}

async function sameEvents({ checkouts }: Comparison, before: Run, after: Run): Promise<boolean> {
  const events = differences(await eventsOf(checkouts.after, before.store), await eventsOf(checkouts.after, after.store));
  console.log(events.length === 0 ? "events: same" : `events: ${events.length} differ\n  ${events.slice(0, SHOWN_DIFFERENCES).join("\n  ")}`);
  return events.length === 0;
}

/**
 * Each id's line, the last copy of it, as a hash: two stores hold the same events when these are equal, whatever order their lines are in.
 * @param checkout the checkout whose line reader is used
 * @param store the store that is read
 */
async function eventsOf(checkout: string, store: string): Promise<Map<string, string>> {
  const { eachLine } = await moduleOf(checkout, "src/trace/store/store-reading.ts");
  const events = new Map<string, string>();
  readingFile(store, (fd) => eachLine(fd, (line: Buffer) => {
    if (line.length > 0) events.set(JSON.parse(line.toString("utf8")).id, createHash("sha1").update(line).digest("base64"));
  }));
  return events;
}

function readingFile(path: string, read: FileReader): void {
  const fd = openSync(path, "r");
  try {
    read(fd);
  } finally {
    closeSync(fd);
  }
}

function differences(before: Map<string, string>, after: Map<string, string>): string[] {
  const ids = new Set([...before.keys(), ...after.keys()]);
  return [...ids].filter((id) => before.get(id) !== after.get(id)).map((id) => `${id}: ${before.has(id) ? "" : "not "}before, ${after.has(id) ? "" : "not "}after`);
}

function sameReport({ checkouts }: Comparison, before: Run, after: Run): boolean {
  const isReport = costOf(checkouts.before, before.store) === costOf(checkouts.after, after.store);
  console.log(`report: ${isReport ? "same" : "differs"}`);
  return isReport;
}

function costOf(checkout: string, store: string): string {
  const out = execFileSync(process.execPath, [BEFORE_HEAP, join(checkout, "src/commands/trace/trace-cli.ts"), "cost", "--by", "row", "--store", store], { encoding: "utf8", maxBuffer: OUTPUT_LIMIT_BYTES });
  return out.replaceAll(store, "<store>");
}

/** Adds the same duplicates to the stores of `before` and `after`, and says whether each side of `comparison` finds the same. */
function samePlanted(comparison: Comparison, before: Run, after: Run): boolean {
  plant(before.store, [before.store, after.store]);
  setBackHourlyClock(before.store);
  const nothing = withNothingNew(comparison);
  const found = ([["before", before], ["after", after]] as const).map(([side, { store }]) => {
    const { duplicates, extra } = child(side, { checkout: comparison.checkouts[side], action: "ingest", storePath: store, inputs: nothing, now: comparison.now });
    return JSON.stringify([duplicates.toSorted((a, b) => compareCodeUnits(String(a), String(b))), extra]);
  });
  console.log(found[0] === found[1] ? `duplicates: same ${found[0]}` : `duplicates: differ\n  before ${found[0]}\n  after ${found[1]}`);
  return found[0] === found[1];
}

/** The same lines added to both `stores`: an identical copy of some events of `source`, and a differing copy of one. */
function plant(source: string, stores: string[]): void {
  const lines = readFirstLines(source, PLANTED_IDS);
  const differing = JSON.stringify({ ...JSON.parse(lines[0] as string), planted: true });
  for (const store of stores) appendFileSync(store, `${[...lines, differing].join("\n")}\n`);
}

function readFirstLines(store: string, count: number): string[] {
  const head = execFileSync("grep", ["-m", String(count), ".", store], { encoding: "utf8", maxBuffer: OUTPUT_LIMIT_BYTES });
  return head.split("\n").filter((line) => line !== "");
}

/** The old code checks for duplicates only on an hourly run, so the clock of its copy at `store` is set back. */
function setBackHourlyClock(store: string): void {
  if (!existsSync(stateOf(store))) return;
  const state = JSON.parse(readFileSync(stateOf(store), "utf8"));
  writeFileSync(stateOf(store), JSON.stringify({ ...state, lastRekeyAt: 0 }));
}

function withNothingNew({ work, inputs }: Comparison): Inputs {
  const empty = join(work, "nothing");
  mkdirSync(empty, { recursive: true });
  return { ...inputs, root: empty, codexRoot: empty, ghLedgers: [], deferralLogs: [], servedLogs: [] };
}

function withinTargets({ wall, peakMb }: Figures): boolean {
  return wall < WALL_TARGET_SECONDS && peakMb < MEMORY_TARGET_MB;
}

await main();
