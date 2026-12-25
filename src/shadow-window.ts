#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: shadow-window -- ONE tick of the candidate gate beside the live one, over a copy of the state, appended to a diff record
/**
 * Writes only the copy directory, one line of the diff record, and the window marker (created by `--arm`, removed when the window ends).
 * Never a state file or the handoff queue, and never the live directory otherwise.
 */
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync }
  from "node:fs";
import { execFileSync, spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from "node:child_process";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { diffOrders, LIVE_STATE_DIR } from "./readings/shadow-gate.ts";
import { SHADOW_WINDOW_MARKER } from "./readings/shadow-reads.ts";
import { localImports } from "./lib/local-import-closure.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "./host/host-config.ts";
import { flagValue, refuseUnknownFlags } from "./lib/cli-flags.ts";
import { lastRecorded, readRecordRows, ticksRecorded } from "./shadow-window/diff-record.ts";
import { HARD_STOP_MS, TICK_INTERVAL_MS, WINDOW_TICKS, disableTimerNow, endWindow, stopReason } from "./shadow-window/window-end.ts";
import { gapBetween, gapRow } from "./shadow-window/gap-reading.ts";
export { HARD_STOP_HOURS, HARD_STOP_MS, TICK_INTERVAL_MS, WINDOW_TICKS, disableTimerNow, endWindow, stopReason } from "./shadow-window/window-end.ts";
export { gapBetween, gapRow } from "./shadow-window/gap-reading.ts";
import { readWindowMarker, refuseBeforeReading } from "./shadow-window/window-marker.ts";
import { runAsCandidateChild } from "./shadow-window/candidate-child.ts";
export { isTickRow, ticksRecorded, readRecordRows, lastRecorded } from "./shadow-window/diff-record.ts";
export { readWindowMarker, refuseBeforeReading } from "./shadow-window/window-marker.ts";

/** `0` a tick was recorded, or there was none to record; `2` a path was refused or an input could not be read. */
export const EXIT = { OK: 0, REFUSED: 2 };

/** The directory where the live tick leaves its reads, one file per tick. */
export const READS_DIR = "shadow-reads";
export const COPY_MARKER = SHADOW_COPY_MARKER;
/** Handed to the candidate so one that reads local state can read the COPY; `decide` has no parameter for it. The gate honours it in `host-config.ts`'s `stateEntryPath`. */
export const STATE_DIR_ENV = SHADOW_STATE_DIR_ENV;

const SELF = fileURLToPath(import.meta.url);
/** The tool this runner runs from (its `src/..`), wherever it is checked out: `--arm` compares the candidate against it. Not imported from `host-units.ts`, whose closure needs git history. */
const TOOL_ROOT = resolve(dirname(SELF), "..");
/** A candidate that has not answered in this long is recorded as failed; it must not hold the next tick's turn. */
const CANDIDATE_TIMEOUT_MS = 120_000;
const CANDIDATE_MAX_BUFFER = 32 * 1024 * 1024;
const STDERR_TAIL_CHARS = 2000;

/** What the runner asks of `spawnSync` to run the candidate's child: a test hands one that answers in its own process. */
export type CandidateSpawn = (file: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) => Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr" | "signal" | "error">;

/**
 * @param orders the orders a tick produced
 * @returns the distinct causes that fired, for the window's seven-day coverage rule
 */
const causesOf = (orders: any[]): string[] => [...new Set(orders.map((o) => String(o?.cause ?? "")))].sort();

const KNOWN_FLAGS = ["--live-dir=", "--copy-dir=", "--record=", "--candidate=", "--candidate-child", "--module=", "--window-timer=", "--arm"];

/**
 * One invocation is one tick. Running it every two minutes for 1,440 ticks is a host arrangement, and this file does not start it.
 */
export async function main() {
  refuseUnknownFlags(KNOWN_FLAGS, { entry: import.meta.url, command: "node packages/agent-org/src/shadow-window.ts" });
  const argv = process.argv.slice(2);
  if (argv.includes("--candidate-child")) return runAsCandidateChild(String(flagValue(argv, "module")));
  const copyDir = flagValue(argv, "copy-dir"), recordPath = flagValue(argv, "record"), candidate = flagValue(argv, "candidate");
  if (!copyDir || !recordPath || !candidate) refuseUsage();
  return runOnce(argv, { copyDir, recordPath, candidate });
}

function refuseUsage(): never {
  process.stderr.write("usage: shadow-window.ts --copy-dir=<dir> --record=<file.jsonl> --candidate=<module exporting decide> [--live-dir=<dir>] [--window-timer=<unit> | --arm]\n");
  process.exit(EXIT.REFUSED);
}

function runOnce(argv: string[], given: { copyDir: string; recordPath: string; candidate: string; }): void {
  const liveDir = flagValue(argv, "live-dir"), timerUnit = flagValue(argv, "window-timer");
  try {
    invoke(argv, { ...given, liveDir, timerUnit });
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(EXIT.REFUSED);
  }
}

function invoke(argv: string[], { timerUnit, ...job }: { liveDir?: string; copyDir: string; recordPath: string; candidate: string; timerUnit?: string; }): void {
  if (argv.includes("--arm")) return void process.stdout.write(armReport(armWindow(job), timerUnit));
  if (timerUnit) return void process.stdout.write(windowReport(windowTick({ ...job, timerUnit })));
  const { status, record } = shadowTick(job);
  process.stdout.write(status === "QUIET" ? "QUIET: no tick newer than the record\n"
    : `RECORDED tick ${record?.tick} (${record?.utc}): ${record?.differences.length} difference(s)\n`);
}

/**
 * ARM THE WINDOW, ONCE: create the marker whose content is T0, and nothing else. REFUSES an armed window (naming its T0), a record that already
 * holds rows (a stopped window's record is evidence, so move it aside), a copy or record inside the live directory, and a candidate whose closure
 * does not match this tool's. Atomic (a temp name, then `rename`), so the live tap never sees half a marker.
 * @param given the arming inputs
 * @param given.liveDir the live state directory, which holds the marker
 * @param given.copyDir the copy the candidate reads
 * @param given.recordPath the diff record
 * @param given.candidate the candidate's module, exporting decide
 * @param given.toolRoot this tool's package root, which the candidate's closure must match
 * @param given.now the time T0 is taken from
 * @param given.headOf reads a checkout's HEAD commit, or null
 */
export function armWindow({ liveDir = LIVE_STATE_DIR, copyDir, recordPath, candidate, toolRoot = TOOL_ROOT, now = new Date(), headOf: head = headOf }: { liveDir?: string; copyDir: string; recordPath: string; candidate: string; toolRoot?: string; now?: Date; headOf?: (root: string) => string | null; }) {
  const { files, commits } = checkedForArming({ liveDir, copyDir, recordPath, candidate, toolRoot, head });
  const marker = markerOf({ now, candidate, toolRoot, commits });
  writeWindowMarker({ liveDir, marker });
  return { ...marker, files };
}

function checkedForArming({ liveDir, copyDir, recordPath, candidate, toolRoot, head }: { liveDir: string; copyDir: string; recordPath: string; candidate: string; toolRoot: string; head: (root: string) => string | null; }): { files: number; commits: { candidate: string; tool: string; }; } {
  refuseUnarmed({ liveDir, copyDir, recordPath });
  const { files, differing } = closureCorrespondence({ candidate, toolRoot });
  if (differing.length > 0) {
    throw new Error(`REFUSING: the candidate does not correspond to this checkout; ${differing.length} of ${files} files in its import closure differ or are absent: ${differing.join(", ")}`);
  }
  return { files, commits: commitsOf({ candidate, toolRoot, head }) };
}

function refuseUnarmed({ liveDir, copyDir, recordPath }: { liveDir: string; copyDir: string; recordPath: string; }): void {
  refuseBeforeReading({ liveDir, copyDir, recordPath });
  const armed = readWindowMarker(liveDir);
  if (armed !== null) throw new Error(`REFUSING: the window is already armed (T0 ${armed.t0}); it is armed once, and a stop declares it not-started before a new T0.`);
  if (readRecordRows(recordPath).length > 0) throw new Error(`REFUSING: the diff record ${recordPath} already holds rows; a stopped window's record is evidence, so move it aside before a new T0.`);
}

function commitsOf({ candidate, toolRoot, head }: { candidate: string; toolRoot: string; head: (root: string) => string | null; }): { candidate: string; tool: string; } {
  const commits = { candidate: head(dirname(dirname(resolve(candidate)))), tool: head(toolRoot) };
  if (commits.candidate === null || commits.tool === null) {
    throw new Error(`REFUSING: the ${commits.candidate === null ? "candidate checkout" : "tool checkout"} has no readable HEAD, and the arming comment names the pair of commits.`);
  }
  return { candidate: commits.candidate, tool: commits.tool };
}

function markerOf({ now, candidate, toolRoot, commits }: { now: Date; candidate: string; toolRoot: string; commits: { candidate: string; tool: string; }; }) {
  const t0 = now.toISOString();
  return { schema: 1, t0, tEnd: new Date(now.getTime() + WINDOW_TICKS * TICK_INTERVAL_MS).toISOString(),
    hardStop: new Date(now.getTime() + HARD_STOP_MS).toISOString(), tickLimit: WINDOW_TICKS,
    candidate: { module: resolve(candidate), commit: commits.candidate }, tool: { root: toolRoot, commit: commits.tool } };
}

function writeWindowMarker({ liveDir, marker }: { liveDir: string; marker: object; }): void {
  const temp = join(liveDir, `.${SHADOW_WINDOW_MARKER}.tmp`);
  writeFileSync(temp, `${JSON.stringify(marker, null, 2)}\n`);
  renameSync(temp, join(liveDir, SHADOW_WINDOW_MARKER));
}

/**
 * THE CORRESPONDENCE: the candidate checkout's package root (its `src/..`) against the tool this runner runs from (its own `src/..`; in the
 * monorepo that is `packages/agent-org`, standalone it is the checkout itself), file by file over the candidate gate's import closure. A candidate
 * file that differs or is absent here is NAMED; an empty list is the only "corresponds".
 * @param where the candidate and the tool root to compare
 * @param where.candidate the candidate's entry module
 * @param where.toolRoot the tool checkout's package root to compare against
 * @returns the file count, and the files that differ
 */
export function closureCorrespondence({ candidate, toolRoot }: { candidate: string; toolRoot: string; }): { files: number; differing: string[]; } {
  const candidateRoot = dirname(dirname(resolve(candidate)));
  const files = candidateClosure(candidate);
  const differing = files.filter((file) => {
    const mine = join(toolRoot, relative(candidateRoot, file));
    return !existsSync(mine) || readFileSync(mine, "utf8") !== readFileSync(file, "utf8");
  }).map((file) => relative(candidateRoot, file).split(sep).join("/"));
  return { files: files.length, differing };
}

/**
 * Every file the candidate's entry reaches by relative import, itself included.
 * @param entry the candidate's entry module
 * @returns every file the entry reaches, itself included
 */
export function candidateClosure(entry: string): string[] {
  const seen = new Set([resolve(entry)]);
  const queue = [resolve(entry)];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    localImports(file).forEach((next) => {
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    });
  }
  return [...seen].sort();
}

/**
 * @param root the checkout's root directory
 * @returns the checkout's HEAD, or null when it cannot be read
 */
function headOf(root: string): string | null {
  try {
    return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/**
 * @param armed the marker just written
 * @param armed.t0 the window's T0
 * @param armed.tEnd the end of the tick count
 * @param armed.hardStop the wall-clock stop
 * @param armed.candidate the candidate's commit and module
 * @param armed.tool the tool's commit and root
 * @param armed.files how many files the closure has
 * @param timer the window's timer unit, or undefined when none was given
 */
function armReport({ t0, tEnd, hardStop, candidate, tool, files }: ReturnType<typeof armWindow>, timer: string | undefined) {
  return [`ARMED: the shadow window's marker is created (the live gate's tap is on)`,
    `T0:        ${t0}`, `T-end:     ${tEnd}  (T0 + ${WINDOW_TICKS} ticks at two minutes)`, `Hard stop: ${hardStop}  (T0 + 52 hours, whichever comes first)`,
    `Candidate: ${candidate.commit} (${candidate.module})`, `Tool:      ${tool.commit} (${tool.root})`,
    `Closure:   ${files} files, byte-identical`,
    ...(timer === undefined ? [] : [`Stop:      systemctl --user disable --now ${timer}`])].join("\n") + "\n";
}

/**
 * ONE tick: refuse, refresh the copy, take the oldest unrecorded tick, run the candidate over it, append one line.
 * `windowed` (the unit's run) adds a boot id to the line and, when ticks are missing before this one, a gap row BEFORE it, and its `t0Ms` keeps a
 * tick from before the window out of both the choice of the next tick and the gap arithmetic.
 * @param given the inputs of one tick
 * @param given.liveDir the live state directory, read only
 * @param given.copyDir the copy the candidate reads, refilled every tick
 * @param given.recordPath the diff record
 * @param given.candidate the candidate's module, exporting decide
 * @param given.now the time the row is stamped with
 * @param given.windowed the unit's run, absent for a plain tick
 * @param given.windowed.bootId the host's boot id
 * @param given.windowed.t0Ms the window's T0 in UTC milliseconds
 * @param given.spawn starts the candidate's child, the real `spawnSync` unless a test hands another
 */
export function shadowTick({ liveDir = LIVE_STATE_DIR, copyDir, recordPath, candidate, now = new Date(), windowed, spawn = spawnSync }: { liveDir?: string; copyDir: string; recordPath: string; candidate: string; now?: Date; windowed?: { bootId: string | null; t0Ms: number; }; spawn?: CandidateSpawn; }): { status: "QUIET" | "RECORDED"; record?: ReturnType<typeof buildRecord>; } {
  refuseBeforeReading({ liveDir, copyDir, recordPath });
  const last = lastRecorded(recordPath, windowed?.t0Ms);
  const next = nextTickFile({ liveDir, after: last?.tickMs ?? null, notBefore: windowed?.t0Ms });
  if (next === null) return { status: "QUIET" };
  return recordTick({ liveDir, copyDir, recordPath, candidate, now, windowed, last, next, spawn });
}

function recordTick({ liveDir, copyDir, recordPath, candidate, now, windowed, last, next, spawn }: { spawn: CandidateSpawn; liveDir: string; copyDir: string; recordPath: string; candidate: string; now: Date; windowed: { bootId: string | null; t0Ms: number; } | undefined; last: { tickMs: number; bootId: string | null; } | null; next: { tickMs: number; path: string; }; }): { status: "RECORDED"; record: ReturnType<typeof buildRecord>; } {
  refreshCopy({ liveDir, copyDir });
  const { record, gapBefore } = runTick({ next, candidate, copyDir, last, now, windowed, spawn });
  mkdirSync(dirname(recordPath), { recursive: true });
  if (windowed !== undefined && gapBefore !== null && last !== null) {
    appendRow(recordPath, gapRow({ gap: gapBefore, tickMs: next.tickMs, last, rows: readRecordRows(recordPath), now, bootId: windowed.bootId }));
  }
  appendRow(recordPath, record);
  return { status: "RECORDED", record };
}

function runTick({ next, candidate, copyDir, last, now, windowed, spawn }: { spawn: CandidateSpawn; next: { tickMs: number; path: string; }; candidate: string; copyDir: string; last: { tickMs: number; bootId: string | null; } | null; now: Date; windowed: { bootId: string | null; t0Ms: number; } | undefined; }): { record: ReturnType<typeof buildRecord>; gapBefore: ReturnType<typeof gapBetween>; } {
  const { tick, args, orders } = JSON.parse(readFileSync(next.path, "utf8"));
  const answer = runCandidate({ module: candidate, args, copyDir, spawn });
  const gapBefore = gapBetween(last?.tickMs ?? null, next.tickMs);
  const record = buildRecord({ tickMs: next.tickMs, tick: Number.isInteger(tick) ? tick : null, live: orders, candidate: answer, gapBefore, now,
    ...(windowed === undefined ? {} : { bootId: windowed.bootId }) });
  return { record, gapBefore };
}

/**
 * @param recordPath the diff record to append to
 * @param row the record to append as one JSON line
 */
export function appendRow(recordPath: string, row: object) {
  appendFileSync(recordPath, `${JSON.stringify(row)}\n`);
}

/**
 * Whether `source` is copied: all but a socket, such as the jobserver's, which `cpSync` cannot copy and a gate does not read.
 * @param source the live entry to copy
 */
const isCopied = (source: string): boolean => !lstatSync(source).isSocket();

/**
 * Empty `copyDir` and refill it from `liveDir`, so the candidate reads what the live gate read. Refuses a non-empty
 * directory this runner did not make: emptying one it did not make is how a mistyped path deletes somebody's files.
 * `dereference` so a symlink in the live directory becomes bytes, never a way back to a live file.
 * @param given the two directories
 * @param given.liveDir the live state directory, read only
 * @param given.copyDir the copy to empty and refill
 */
export function refreshCopy({ liveDir, copyDir }: { liveDir: string; copyDir: string; }) {
  mkdirSync(copyDir, { recursive: true });
  const held = readdirSync(copyDir);
  if (held.length > 0 && !held.includes(COPY_MARKER)) {
    throw new Error(`REFUSING: ${copyDir} is not empty and was not made by this runner (no ${COPY_MARKER}); it will not be emptied.`);
  }
  for (const name of held) rmSync(join(copyDir, name), { recursive: true, force: true });
  for (const name of readdirSync(liveDir)) {
    if (name !== READS_DIR) cpSync(join(liveDir, name), join(copyDir, name), { recursive: true, dereference: true, filter: isCopied });
  }
  writeFileSync(join(copyDir, COPY_MARKER), "made by shadow-window.ts; emptied and refilled from the live directory every tick\n");
}

/**
 * The OLDEST tick file newer than the last one recorded, or `null`. Ordered by the number in its name (the tick's UTC
 * milliseconds), never by directory order or mtime. `notBefore` (the window's T0) skips a file from a tick that began before the window: it is
 * not one of its 1,440, and taking it would also record the hours up to T0 as a gap that never happened. The live gate has no seam for outside
 * reads and writes state when run, so its tick leaves these files for this runner instead.
 * @param where the directory and the ticks to look between
 * @param where.liveDir the live state directory
 * @param where.after the last recorded tick's UTC milliseconds, or null for none
 * @param where.notBefore the window's T0 in UTC milliseconds, 0 for none
 * @returns the tick's UTC milliseconds and file path, or null
 */
export function nextTickFile({ liveDir, after, notBefore = 0 }: { liveDir: string; after: number | null; notBefore?: number; }): { tickMs: number; path: string; } | null {
  const dir = join(liveDir, READS_DIR);
  if (!existsSync(dir)) return null;
  const found = readdirSync(dir).map((name) => ({ name, tickMs: Number(name.replace(/\.json$/, "")) }))
    .filter(({ name, tickMs }) => name.endsWith(".json") && Number.isSafeInteger(tickMs) && tickMs >= notBefore && (after === null || tickMs > after))
    .sort((a, b) => a.tickMs - b.tickMs);
  return found.length === 0 ? null : { tickMs: found[0].tickMs, path: join(dir, found[0].name) };
}

/**
 * Run the candidate gate over one tick's `args`, with the COPY as the state it may read. It runs only the candidate, over the recorded args,
 * which also removes `decide`'s own `Date.now()` skew, so a difference here is the code and never the clock.
 * @param given the candidate and the tick it runs over
 * @param given.module the candidate's module path
 * @param given.args the tick's args, as recorded
 * @param given.copyDir the copy the candidate may read
 * @param given.spawn starts the child, the real `spawnSync` unless a test hands another
 */
export function runCandidate({ module, args, copyDir, spawn = spawnSync }: { module: string; args: unknown; copyDir: string; spawn?: CandidateSpawn; }): { exit: number | null; orders: any[] | null; error: string | null; } {
  const run = spawn(process.execPath, [SELF, "--candidate-child", `--module=${module}`], {
    input: JSON.stringify(args), encoding: "utf8", timeout: CANDIDATE_TIMEOUT_MS, maxBuffer: CANDIDATE_MAX_BUFFER, env: { ...process.env, [STATE_DIR_ENV]: copyDir } });
  if (run.status !== 0) {
    const how = run.error?.message ?? (run.signal ? `killed by ${run.signal}` : "");
    return { exit: run.status, orders: null, error: `${how} ${(run.stderr ?? "").slice(-STDERR_TAIL_CHARS)}`.trim() };
  }
  return answerOf(run.stdout);
}

function answerOf(stdout: string): { exit: number | null; orders: any[] | null; error: string | null; } {
  const failure = { exit: 0, orders: null, error: "exit 0 but stdout was not a JSON array of orders" };
  try {
    const orders = JSON.parse(stdout);
    return Array.isArray(orders) ? { exit: 0, orders, error: null } : failure;
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // falls through to the one report below, which names what was wrong
    return failure;
  }
}

/**
 * `bootId` is carried only by a WINDOWED run (the field is absent otherwise), so a later gap can be told apart as a host restart.
 * @param given the parts of one tick's record
 * @param given.tickMs the tick's UTC milliseconds
 * @param given.tick the tick's counter, or null
 * @param given.live the orders the live gate recorded
 * @param given.candidate the candidate's answer
 * @param given.gapBefore the missing ticks before this one, or null
 * @param given.now the time the row is stamped with
 * @param given.bootId the host's boot id, absent for a plain tick
 */
export function buildRecord({ tickMs, tick, live, candidate, gapBefore, now, bootId }: { tickMs: number; tick: number | null; live: any[]; candidate: ReturnType<typeof runCandidate>; gapBefore: ReturnType<typeof gapBetween>; now: Date; bootId?: string | null; }) {
  const answered = candidate.orders !== null;
  return {
    tick, tickMs, utc: new Date(tickMs).toISOString(), recordedAt: now.toISOString(), gapBefore,
    ...(bootId === undefined ? {} : { bootId }),
    live, candidate: candidate.orders, candidateExit: candidate.exit,
    differences: answered ? diffOrders(live, (candidate.orders as any[])) : [candidateFailure(candidate)],
    causes: { live: causesOf(live), candidate: answered ? causesOf((candidate.orders as any[])) : null },
  };
}

/**
 * A candidate that did not answer is ONE difference naming how it ended, not one per live order: nothing was said, so
 * there is nothing to line up against.
 * @param given how the candidate ended
 * @param given.exit the candidate's exit code, or null
 * @param given.orders the orders it answered with, or null when it did not answer
 * @param given.error what went wrong, from its stderr or the runner
 */
function candidateFailure({ exit, error }: { exit: number | null; orders: any[] | null; error: string | null; }) {
  return { causeKey: `candidate-exit:${exit ?? "none"}`, live: null, candidate: null, exit, error };
}

/**
 * ONE WINDOWED TICK: dormant with no marker, ended once a stop row exists, otherwise one tick of the candidate, and the stop fires here.
 * Installing the units starts nothing, because with no marker this does nothing. A refusal inside the tick is a `refused` row (time and cause)
 * before it is rethrown, so the unit fails visibly AND the record has the hole.
 * The paths are refused first and BEFORE any row, because a record inside the live directory is not a place to write one.
 * @param given the inputs of one windowed tick
 * @param given.liveDir the live state directory, read only
 * @param given.copyDir the copy the candidate reads
 * @param given.recordPath the diff record
 * @param given.candidate the candidate's module, exporting decide
 * @param given.timerUnit the systemd unit to disable when the window ends
 * @param given.now the time the window is checked against
 * @param given.bootId the host's boot id, or null when unknown
 * @param given.disableTimer how the timer is stopped
 */
export function windowTick({ liveDir = LIVE_STATE_DIR, copyDir, recordPath, candidate, timerUnit, now = new Date(), bootId = currentBootId(), disableTimer = disableTimerNow }: { liveDir?: string; copyDir: string; recordPath: string; candidate: string; timerUnit: string; now?: Date; bootId?: string | null; disableTimer?: (unit: string) => void; }): { status: "NOT-OPEN" | "ENDED" | "STOPPED" | "QUIET" | "RECORDED"; cause?: string; record?: ReturnType<typeof buildRecord>; ticks?: number; } {
  refuseBeforeReading({ liveDir, copyDir, recordPath });
  const marker = readWindowMarker(liveDir);
  if (marker === null) return { status: "NOT-OPEN" };
  const ended = readRecordRows(recordPath).find((row) => row.kind === "stop");
  if (ended !== undefined) return endedWindow({ liveDir, timerUnit, disableTimer, ended });
  return tickUnlessStopped({ liveDir, copyDir, recordPath, candidate, now, bootId, timerUnit, disableTimer, t0Ms: Date.parse(marker.t0) });
}

function endedWindow({ liveDir, timerUnit, disableTimer, ended }: { liveDir: string; timerUnit: string; disableTimer: (unit: string) => void; ended: { cause: string; ticks: number; }; }): { status: "ENDED"; cause: string; ticks: number; } {
  endWindow({ liveDir, timerUnit, disableTimer });
  return { status: "ENDED", cause: ended.cause, ticks: ended.ticks };
}

function tickUnlessStopped({ liveDir, copyDir, recordPath, candidate, now, bootId, timerUnit, disableTimer, t0Ms }: { liveDir: string; copyDir: string; recordPath: string; candidate: string; now: Date; bootId: string | null; timerUnit: string; disableTimer: (unit: string) => void; t0Ms: number; }): ReturnType<typeof windowTick> {
  const ticks = ticksRecorded(readRecordRows(recordPath), t0Ms);
  const before = stopReason({ ticks, t0Ms, now });
  if (before !== null) return stopWindow({ cause: before, ticks, recordPath, liveDir, timerUnit, now, disableTimer });
  const result = tickOrRecordRefusal({ liveDir, copyDir, recordPath, candidate, now, bootId, t0Ms });
  const after = ticksRecorded(readRecordRows(recordPath), t0Ms);
  const reason = stopReason({ ticks: after, t0Ms, now });
  if (reason !== null && result.status === "RECORDED") return { ...stopWindow({ cause: reason, ticks: after, recordPath, liveDir, timerUnit, now, disableTimer }), record: result.record };
  return { ...result, ticks: after };
}

/** The host's boot id, which changes when the host restarted; `null` where it cannot be read, which is never read as "the same boot". */
export function currentBootId() {
  try {
    return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() || null;
  } catch {
    return null;
  }
}

function tickOrRecordRefusal({ bootId, t0Ms, ...job }: Parameters<typeof shadowTick>[0] & { bootId: string | null; t0Ms: number; }) {
  try {
    return shadowTick({ ...job, windowed: { bootId, t0Ms } });
  } catch (error) {
    recordRefusal({ recordPath: job.recordPath, now: job.now, cause: (error as Error).message });
    throw error;
  }
}

function recordRefusal({ recordPath, now, cause }: { recordPath: string; now: Date | undefined; cause: string; }): void {
  try {
    mkdirSync(dirname(recordPath), { recursive: true });
    appendRow(recordPath, { kind: "refused", at: (now ?? new Date()).toISOString(), cause });
  } catch (appendError) {
    process.stderr.write(`could not record the refusal either: ${(appendError as Error).message}\n`);
  }
}

/**
 * The stop row first, so the record says why it ended even if the two steps after it fail; then the end itself.
 * @param given the stop and where it is recorded
 * @param given.cause the stop reason, count or wall-clock
 * @param given.ticks the ticks recorded
 * @param given.recordPath the diff record
 * @param given.liveDir the live state directory
 * @param given.timerUnit the systemd unit to disable
 * @param given.now the time the stop is stamped with
 * @param given.disableTimer how the timer is stopped
 */
function stopWindow({ cause, ticks, recordPath, liveDir, timerUnit, now, disableTimer }: { cause: "count" | "wall-clock"; ticks: number; recordPath: string; liveDir: string; timerUnit: string; now: Date; disableTimer: (unit: string) => void; }): { status: "STOPPED"; cause: string; ticks: number; } {
  appendRow(recordPath, { kind: "stop", cause, ticks, at: now.toISOString() });
  endWindow({ liveDir, timerUnit, disableTimer });
  return { status: "STOPPED", cause, ticks };
}

function windowReport({ status, cause, record, ticks }: ReturnType<typeof windowTick>) {
  if (status === "NOT-OPEN") return "NOT-OPEN: no window marker, so nothing is recorded\n";
  if (status === "ENDED" || status === "STOPPED") return `${status}: the window ended (${cause}) at ${ticks} recorded tick(s); the timer is disabled and the marker removed\n`;
  return status === "QUIET" ? "QUIET: no tick newer than the record\n" : `RECORDED tick ${record?.tick} (${record?.utc}): ${record?.differences.length} difference(s); ${ticks} of ${WINDOW_TICKS}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
