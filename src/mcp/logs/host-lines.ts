// @ts-check
import { gigabytes, megabytes } from "../../compile-cache/report.ts";
import type { CompileCacheRead, CompileCacheStatus } from "../../compile-cache/status.types.ts";
import { checkedWords, isOldCheck, lastCheckOf } from "../../install/update/update-safety.ts";
import type { StatusFile, UpdateStatus } from "../../install/update/update-safety.types.ts";
import { compareReleaseTags, isReleaseTag } from "../../lib/versions/release-tag.ts";
import { shareWords } from "../../ticket-mode/board-load/words.ts";
import type { HostPartName, HostRead, PressureRead, ProcessorRead, ServiceRow, StaleHostPart } from "../../ticket-mode/board-routes/host-route.types.ts";
import { githubLines } from "../../ticket-mode/github-line/words.ts";
import { amountWords, gbWords } from "../../ticket-mode/host-memory/words.ts";
import { percentOf } from "../../ticket-mode/host-pressure/host-readings/processor-use.ts";
import { claudeSaid, limitsSaid } from "../../ticket-mode/review-limits/limit-words.ts";
import { agoWords } from "../cap.ts";
import type { FinishedRun, HostLinesOptions, ReadPressure } from "./host-lines.types.ts";

/** `board_status`'s host lines from `host`, or the one line that says `/api/host` could not be read and why (`failure`), as at `now`. PURE. */
export function hostLines(host: HostRead | null, failure: string | null, { now }: HostLinesOptions): string[] {
  if (host === null) return [`Host: unknown (/api/host: ${failure ?? "not served"})`];
  return [loadLine(host, now), ...pressureLines(host, now), ...compileCacheLines(host, now), servicesLine(host.services), versionLine(host.update, now), autoUpdateLine(host.update, now)];
}

/** The pressure line of a host read: its `pressure` as the state with what stalls, the memory and swap free and the load, with what waits to fit and what is frozen, as at `now`. None from a board that serves none. PURE. */
function pressureLines({ pressure }: HostRead, now: number): string[] {
  if (pressure === undefined) return [];
  const figures = "unavailable" in pressure ? [`not read on this host (${pressure.unavailable})`] : [figureWords(pressure), ...boardWords(pressure), ...heavyServiceWords(pressure), ...tokenWords(pressure)];
  return [`Pressure: ${[...figures, ...heldWords(pressure), ...frozenWords(pressure, now)].join("; ")}`];
}

/** The compile cache line of a host read's `compileCache` (HEY-320), as at `now`. None from a board that serves no figure. PURE. */
function compileCacheLines({ compileCache }: HostRead, now: number): string[] {
  return compileCache === undefined ? [] : [`Compile cache: ${compileCacheWords(compileCache, now)}`];
}

/** What `read` says of the cache at `now`: not read before a run has finished. PURE. */
function compileCacheWords(read: CompileCacheRead, now: number): string {
  if (read.kind === "unreadable") return `unknown (${read.why.split("\n", 1)[0].slice(0, 80)})`;
  if (read.kind === "absent") return "not read yet";
  const run = finishedRun(read.status);
  if (run === null) return "not read yet";
  const { endedAt, removed, left, waiting } = run;
  const atLeast = run.complete === false ? "at least " : "";
  const taken = `removed ${grouped(removed.entries)} (${gigabytes(removed)}) ${agoWords(Date.parse(endedAt), now)} ago`;
  const pile = waiting.entries === 0 ? "" : `; ${atLeast}${grouped(waiting.entries)} entries (${gigabytes(waiting)}) ${read.clearingAllowed ? PILE_ALLOWED : PILE_WAITS}`;
  return `${atLeast}${grouped(left.entries)} entries, ${gigabytes(left)} left; ${taken}${pile}${setAsideWords(run, now)}`;
}

/** The folder `lastSetAside` of a status names, as at `now`; nothing when none was ever set aside. PURE. */
function setAsideWords({ lastSetAside }: CompileCacheStatus, now: number): string {
  if (lastSetAside === undefined) return "";
  const { folder, at, indexBytes } = lastSetAside;
  return `; set aside ${folder} (index ${megabytes(indexBytes)}) ${agoWords(Date.parse(at), now)} ago`;
}

const PILE_WAITS = "wait for: atomaut prune-compile-cache --allow-clearing";
const PILE_ALLOWED = "are to be cleared by the coming runs";

/** `status` when a run has written its figures into it, else null: the first run dates the file before it has any. PURE. */
function finishedRun(status: CompileCacheStatus): FinishedRun | null {
  const { endedAt, removed, left, waiting } = status;
  const isFigured = [endedAt, removed, left, waiting].every((figure) => figure !== undefined);
  return isFigured ? (status as FinishedRun) : null;
}

const grouped = (count: number): string => count.toLocaleString("en-US");

/** The figures in `pressure`, of a host that was read. PURE. */
function figureWords(pressure: ReadPressure): string {
  const { state, psi, availableBytes, totalBytes, swapTotalBytes, swapUsedBytes, load, cores } = pressure;
  const stalled = (["memory", "cpu", "io"] as const).map((name) => `${name} ${Number(psi[name].some.avg10.toFixed(1))}%`).join(", ");
  const memory = amountWords({ availableBytes, totalBytes, swapTotalBytes, swapFreeBytes: swapTotalBytes - swapUsedBytes });
  return `${state} (${stalled}); ${memory}; load ${load.toFixed(1)} of ${cores} cores`;
}

/** The `board`'s part in a host's pressure (HEY-274): its share of the disk's writes and the CPU used, and that what it causes itself holds no start. None from an older board. PURE. */
function boardWords({ board }: ReadPressure): string[] {
  if (board === undefined) return [];
  const own = board.setAside.filter((each) => each !== "load");
  return [...shareWords(board.share), ...(own.length === 0 ? [] : [`the board is the main cause of the ${own.join(" and ")} stall, which holds no start`])];
}

/** The `services` outside the runs that hold a token, when any does, of a host's pressure: what each uses, and what it is held to when that is more. PURE. */
function heavyServiceWords({ services }: ReadPressure): string[] {
  const words = services.map(({ service, bytes, recentBytes }) => {
    const lately = gbWords(recentBytes) === gbWords(bytes) ? "" : ` (held to ${gbWords(recentBytes)})`;
    return `${service.replace(/\.service$/, "")} ${gbWords(bytes)}${lately}`;
  });
  return words.length === 0 ? [] : [`services: ${words.join(", ")}`];
}

/** What holds the CPU tokens of a host's `pressure`, as its `tokens` say, and what is kept for short work (HEY-156), when its board says. Leases are listed largest first, runs and services only when any holds a token. PURE. */
function tokenWords({ tokens }: ReadPressure): string[] {
  if (tokens === undefined) return [];
  const { cores, free, reserve, runs, runCores, services, leases } = tokens;
  const held = leases.map(({ name, holder, jobs, memoryBytes }) => `${name} ${holder === "a shell" ? "from" : "of"} ${holder} (${jobs} job${jobs === 1 ? "" : "s"}, ${gbWords(memoryBytes)})`);
  const holders = [
    ...(held.length === 0 ? [] : [`held by ${held.join(", ")}`]),
    ...runWords(runs, runCores),
    ...(services === 0 ? [] : [`${services} service${services === 1 ? "" : "s"}`]),
  ];
  const kept = reserve.tokens === 0 && reserve.memoryBytes === 0 ? "" : `; ${reserve.tokens} core${reserve.tokens === 1 ? "" : "s"} and ${gbWords(reserve.memoryBytes)} kept for short work`;
  return [`tokens: ${[`${free} of ${cores} free`, ...holders].join(", ")}${kept}`];
}

/** The live `runs` and the cores they hold together (`runCores`, which an older board does not say): nothing when there is neither a run nor a core used. PURE. */
function runWords(runs: number, runCores: number | undefined): string[] {
  if (runs === 0 && !runCores) return [];
  const held = runCores === undefined ? "" : ` (${runCores} core${runCores === 1 ? "" : "s"})`;
  return [`${runs} run${runs === 1 ? "" : "s"}${held}`];
}

/** What is `held` to fit the host, when anything is. PURE. */
const heldWords = ({ held }: PressureRead): string[] => (held.length === 0 ? [] : [`held: ${held.map(({ run, brief }) => `${run} (${brief})`).join(", ")}`]);

/** What is `frozen` and for how long at `now`, when anything is. PURE. */
const frozenWords = ({ frozen }: PressureRead, now: number): string[] => (frozen.length === 0 ? [] : [`frozen: ${frozen.map(({ run, since }) => `${run} for ${agoWords(since, now)}`).join(", ")}`]);

/**
 * The auto-update line: when it last checked, from the status file's `checkedAt`. PURE.
 * @param update the update status file as read
 * @param now the moment it is said (ms)
 */
function autoUpdateLine(update: StatusFile, now: number): string {
  if (update.kind === "absent") return "Auto-update: has not run yet";
  if (update.kind === "unreadable") return `Auto-update: status unreadable: ${update.why}`;
  const at = Date.parse(update.status.checkedAt);
  if (Number.isNaN(at)) return `Auto-update: last checked at ${update.status.checkedAt}`;
  return `Auto-update: last checked ${agoWords(at, now)} ago (${new Date(at).toISOString().slice(0, 16)}Z)`;
}

/**
 * The version line: what is deployed against the newest release, from the update status file, read as doctor's update lag reads it. PURE.
 * @param update the update status file as read
 * @param now the moment it is said (ms)
 */
export function versionLine(update: StatusFile, now: number): string {
  if (update.kind === "absent") return "Version: unknown until auto-update has run";
  if (update.kind === "unreadable") return "Version: unknown (the update status is unreadable)";
  if (isOldCheck(lastCheckOf(update), now)) return `Version: ${oldVersionWords(update.status, now)}`;
  const { channel, installed, latest, latestSince } = update.status;
  if (channel === "main") return `Version: follows main at ${installed}`;
  const newest = installed === latest || (isReleaseTag(installed) && isReleaseTag(latest) && compareReleaseTags(latest, installed) <= 0);
  return newest ? `Version: ${installed} deployed, which is the newest release` : `Version: ${installed} deployed, newest release ${latest} (behind since ${latestSince})`;
}

/**
 * What an old check says of the version (HEY-280): what it saw and when, and never what is newest now. PURE.
 * @param status what the check saw
 * @param now the moment it is said (ms)
 */
function oldVersionWords(status: UpdateStatus, now: number): string {
  const { checkedAt, channel, installed, latest } = status;
  const checked = `at the last check, ${checkedWords(checkedAt, now)}`;
  if (channel === "main") return `follows main, at ${installed} ${checked}; whether main has moved since is not known`;
  const isBehind = isReleaseTag(installed) && isReleaseTag(latest) && compareReleaseTags(latest, installed) > 0;
  return `${installed} ${checked}${isBehind ? `, when ${latest} was already out` : ""}; whether a newer release is out is not known`;
}

/** The services nobody is told to have: the voice listener is switched on on purpose (`atomaut start listener`), so a machine that never did is not missing it. */
const OPTIONAL_SERVICES: ReadonlySet<string> = new Set(["listener"]);

/**
 * The services line: those not running first, then the rest, each in `SERVICE_NAMES`' order. An optional service that is not registered is left out. PURE.
 * Services not running come first, in capitals, so that they are seen.
 * @param all the services as the host read them
 */
function servicesLine(all: readonly ServiceRow[]): string {
  const services = all.filter(({ name, state }) => !(state === "not-registered" && OPTIONAL_SERVICES.has(name)));
  const down = services.filter(({ state }) => state !== "running");
  const up = services.filter(({ state }) => state === "running");
  return `Services: ${[...down, ...up].map(serviceWords).join(", ")}`;
}

/**
 * A service in words: `instance running`, or one that is not running in capitals, with why when its state is unknown. PURE.
 * @param service the service's row
 * @param service.name the service's name, such as instance
 * @param service.state the service's state, such as running or not-registered
 * @param service.why the reason its state is unknown, when it is
 */
function serviceWords({ name, state, why }: ServiceRow): string {
  if (state === "running") return `${name} running`;
  return `${name.toUpperCase()} ${state.replace("-", " ")}${why === undefined ? "" : ` (${why.split("\n", 1)[0].slice(0, 80)})`}`;
}

/** Whether the load past the cores was set aside as the board's own (HEY-274), as `pressure` says. PURE. */
const isLoadOwn = (pressure: PressureRead | undefined): boolean => pressure !== undefined && "state" in pressure && pressure.board?.setAside.includes("load") === true;

/**
 * The load line of `host`: the 1-minute load of the cores, and what it means for starts: by the share of the processors in use when the board says it (HEY-451), with the run that has the most runnable processes. Under
 * it, as at `now`, what the board says of the reviewer's Codex limits (HEY-397), of Claude's (HEY-497) and of the line for GitHub's jobs (HEY-690), when it says anything: `check_in` and `board_status` both print this. PURE.
 */
export function loadLine(host: HostRead, now: number): string {
  const { load, cores, pressure, reviewLimits, claudeLimits } = host;
  const codex = reviewLimits === undefined ? [] : [limitsSaid(reviewLimits, now).line];
  const limits = [...codex, ...(claudeLimits === undefined ? [] : [claudeSaid(claudeLimits, now)]), ...githubLines(host.githubLine)].map((line) => `\n${line}`).join("") + staleWords(host.stale, now);
  const figures = pressure !== undefined && "state" in pressure && pressure.processors !== undefined ? pressure : null;
  const minute = figures?.load ?? load[0] ?? 0;
  const past = isLoadOwn(pressure) ? BOARDS_OWN_LOAD : pastWords(figures?.processors);
  const said = minute > cores ? past : withinWords(figures?.processors);
  return `Host: load ${minute.toFixed(1)} (1 min) of ${cores} cores${said}${limits}`;
}

/** What each part of the read is called. */
const HOST_PARTS: Readonly<Record<HostPartName, string>> = { services: "services", compileCache: "compile cache", reviewLimits: "Codex limits", claudeLimits: "Claude limits", githubLine: "GitHub line" };

/** The line saying which parts of `stale` the board did not read in time (HEY-660), each with the age of the reading it gave instead, as at `now`; nothing when every part is fresh. PURE. */
function staleWords(stale: readonly StaleHostPart[] | undefined, now: number): string {
  if (stale === undefined) return "";
  const parts = stale.map(({ part, at, why }) => {
    const age = at === null ? "not read yet" : `as read ${agoWords(at, now)} ago`;
    return `${HOST_PARTS[part]} ${age}${why === undefined ? "" : ` (${why.split("\n", 1)[0].slice(0, 80)})`}`;
  });
  return `\nHost parts not read in time: ${parts.join(", ")}`;
}

/** What a load within the cores adds: the share of the processors in use, when `processors` says it. PURE. */
const withinWords = (processors: ProcessorRead | undefined): string => (processors === undefined ? "" : `, ${percentOf(processors.inUse)}% of the processors in use`);

const BOARDS_OWN_LOAD = ", past them, which the board causes itself, so that holds no start";

/** What a load past the cores that the board does not cause means: what `processors` says, and, from a board that says nothing of them, that the board starts nothing. PURE. */
function pastWords(processors: ProcessorRead | undefined): string {
  if (processors === undefined) return ", past them: the board starts nothing";
  const { inUse, isHolding, runnable, most } = processors;
  const share = `${percentOf(inUse)}% of the processors in use`;
  const verdict = isHolding ? `, past them, and ${share}: the board starts nothing` : `, past them, but only ${share}, so that holds no start`;
  return most === null ? verdict : `${verdict}; most runnable: ${most.run} (${most.runnable}${runnable === null ? "" : ` of ${runnable}`})`;
}
