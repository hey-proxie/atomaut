/**
 * Reads the folder of a check-in burst (HEY-660): which part of each late call took the time, beside what the board's threads did then. `analyse.ts` is its command.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { SNAPSHOT_MS } from "../../../src/ticket-mode/board-thread.ts";
import { parseMinutes } from "../../../src/ticket-mode/instance-health/loop-minutes.ts";
import type { CpuProfile } from "../../../src/ticket-mode/loop-holds/loop-holds.types.ts";
import { runningIn } from "../../../src/ticket-mode/loop-holds/naming.ts";
import type { Burst, CallerCall } from "../burst.types.ts";
import type { BoardFile, BurstReading, BusyStretch, CallerFile, Count, Gap, LateCall, RunFiles, Stretch } from "./analyse.types.ts";
import type { ThreadProfile } from "./inspector.types.ts";
import { LATE_MS, splitCall } from "./parts.ts";
import type { ProcessRecord, Span, Split } from "./parts.types.ts";
import { holdsIn, seenIn } from "./samples-reading.ts";
import type { Sample } from "./sampling.types.ts";

const US_PER_MS = 1000;
/** A snapshot is posted each second, so one older than this means the board thread was held for over a second. */
const STALE_MS = SNAPSHOT_MS + LATE_MS;
const HEAD = "| Burst | Profiled | /api/host, ms | check_in, ms | ticket, ms | Connecting, ms | /api/host in the board, its minute, ms | Board loop max, ms | Snapshot age, ms | Disk full, % | Held over 1 s |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |";

/** The report of a run's `bursts`, in markdown. PURE. */
export function report(bursts: readonly BurstReading[]): string {
  const late = bursts.flatMap(({ number, calls }) => calls.filter(({ isLate }) => isLate).map((call) => lateLine(number, call)));
  const totals = `Calls that failed: ${totalOf(bursts, ({ failed }) => failed)}. Reads an answer said were late: ${totalOf(bursts, ({ latePhrases }) => latePhrases)}.`;
  return [verdict(bursts), "", HEAD, ...bursts.map((burst) => row(burst)), "", totals, "", `Late calls: ${late.length}`, ...late].join("\n");
}

/** The one sentence the run answers of its `bursts`: a real hold is the board thread busy for over a second during a late call. PURE. */
function verdict(bursts: readonly BurstReading[]): string {
  const late = lateCalls(bursts);
  if (late.length === 0) return "No call was late while the board was measured.";
  const [held] = late.flatMap(({ holds }) => holds).toSorted((a, b) => b.ms - a.ms);
  if (held !== undefined) return `The board thread was held: ${held.running}, for ${held.ms} ms, during a late call.`;
  const unnamed = unnamedHold(bursts);
  if (unnamed !== null) return unnamed;
  const [part] = late.map(({ call }) => call.parts[0]).toSorted((a, b) => b.ms - a.ms);
  return `The board thread was not held during a late call; the longest part of a late call was ${part.name}, ${part.ms} ms.`;
}

/** What says the board thread was held during a burst of `bursts` with a late call, when nothing names what by; null when nothing says so. */
function unnamedHold(bursts: readonly BurstReading[]): string | null {
  const held = measuredOf(bursts).filter(({ calls }) => calls.some(({ isLate }) => isLate)).filter((burst) => isHeld(burst));
  if (held.length === 0) return null;
  return `The board thread was held during a late call (burst ${held.map(({ number }) => number).join(", ")}) and the kept profile does not name what by.`;
}

/** Whether the snapshot went stale (`snapshotAgeMs`), or the board counted a hold (`newHolds`), during the burst. PURE. */
function isHeld({ snapshotAgeMs, newHolds }: BurstReading): boolean {
  return (snapshotAgeMs ?? 0) > STALE_MS || newHolds > 0;
}

/** The `bursts` that are not void and were profiled or sampled. PURE. */
function measuredOf(bursts: readonly BurstReading[]): BurstReading[] {
  return bursts.filter(({ isVoid, hasProfile, isSampled }) => !isVoid && (hasProfile || isSampled));
}

/** The late calls of the `bursts` that were measured, each with the board thread's holds during it. */
function lateCalls(bursts: readonly BurstReading[]): LateCall[] {
  return measuredOf(bursts).flatMap(({ calls, holds }) => lateWith(calls, holds.filter((hold) => hold.thread === "main")));
}

function lateWith(calls: readonly Split[], holds: readonly BusyStretch[]): LateCall[] {
  return calls.filter(({ isLate }) => isLate).map((call) => ({ call, holds: holds.filter((hold) => isDuring(call, hold)) }));
}

/** Whether the call's `span` overlaps the hold `from` one time `to` another. PURE. */
function isDuring({ span }: Split, { from, to }: BusyStretch): boolean {
  return span !== null && span.from < to && from < span.to;
}

function totalOf(bursts: readonly BurstReading[], count: Count): number {
  return bursts.reduce((sum, burst) => sum + count(burst), 0);
}

/** One `burst`'s line of the table: its number, whether it was profiled, its calls' longest times, the board's own, what was seen of the board and what held it. PURE. */
function row(burst: BurstReading): string {
  const { number, isProfiled, isVoid, calls, boardHostMs } = burst;
  const cells = [`${number}${isVoid ? " (void)" : ""}`, isProfiled ? "yes" : "no", ...callCells(calls), longest(boardHostMs), ...seenCells(burst), heldCell(burst)];
  return `| ${cells.join(" | ")} |`;
}

/** The board loop's longest delay, the oldest snapshot and the disk's pressure, as `loopMaxMs`, `snapshotAgeMs` and `diskFullPct` give them. PURE. */
function seenCells({ loopMaxMs, snapshotAgeMs, diskFullPct }: BurstReading): string[] {
  return [loopMaxMs, snapshotAgeMs, diskFullPct].map((value) => String(value ?? "-"));
}

/** What held a thread during the `holds`' burst, or why nothing is said: `isProfiled`, `hasProfile` and `isSampled` say what measured it. PURE. */
function heldCell({ holds, isProfiled, hasProfile, isSampled }: BurstReading): string {
  const held = holds.map(({ thread, ms, running }) => `${thread}: ${ms} ms in ${running}`).join("; ");
  if (held !== "") return held;
  if (hasProfile || isSampled) return "none";
  return isProfiled ? "no profile" : "not measured";
}

/** The longest `/api/host`, `check_in`, `ticket` and connection of the `calls`. PURE. */
function callCells(calls: readonly Split[]): string[] {
  const hostReads = calls.flatMap(({ hostReadMs }) => (hostReadMs === null ? [] : [hostReadMs]));
  const connects = calls.map(({ parts }) => parts.find(({ name }) => name.startsWith("connecting"))?.ms ?? 0);
  return [longest(hostReads), longest(timesOf(calls, "check_in")), longest(timesOf(calls, "ticket")), longest(connects)];
}

function timesOf(calls: readonly Split[], wanted: CallerCall["kind"]): number[] {
  return calls.filter(({ kind }) => kind === wanted).map(({ callMs }) => callMs);
}

const longest = (values: readonly number[]): string => (values.length === 0 ? "-" : String(Math.round(Math.max(...values))));

/** A late call, `id`, of burst `number`: its time (`callMs`), that of `/api/host` (`hostReadMs`), its longest part of `parts` and every other over a second. PURE. */
function lateLine(number: number, { id, hostReadMs, callMs, parts }: Split): string {
  const host = hostReadMs === null ? "" : `, /api/host ${hostReadMs} ms`;
  const named = parts.filter(({ ms }, index) => index === 0 || ms > LATE_MS).map(({ name, ms }) => `${name} ${ms} ms`).join("; ");
  return `- burst ${number}, ${id}: the call took ${callMs} ms${host}. ${named}.`;
}

/** Every burst of the run in `folder`, read. */
export function readRun(folder: string): BurstReading[] {
  const { root } = read(join(folder, "board.json")) as BoardFile;
  const profiles = readdirSync(folder).filter((name) => name.startsWith("profile-"));
  const profiled = profiles.flatMap((name) => (read(join(folder, name)) as ThreadProfile[]).flatMap((thread) => holdsOf(thread, root)));
  const holds = [...profiled, ...holdsIn(textOf(join(folder, "holds.log")))];
  const samples = textOf(join(folder, "figures.jsonl")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Sample);
  const { bursts } = read(join(folder, "caller.json")) as CallerFile;
  return bursts.map((burst) => readingOf({ folder, holds, samples }, burst));
}

/** The text of the file at `path`, or "" when the run wrote none. */
function textOf(path: string): string {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function read(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** The stretches over `LATE_MS` of the `profile` of `thread`, placed on the host's clock by `epochOffsetMs`, named with their frames' paths relative to `root`. */
export function holdsOf({ thread, epochOffsetMs, profile }: ThreadProfile, root: string): BusyStretch[] {
  const wall = (at: number): number => Math.round(epochOffsetMs + at / US_PER_MS);
  const long = busyIn(profile).filter(({ from, to }) => to - from > LATE_MS * US_PER_MS);
  return long.map((stretch) => ({ thread, from: wall(stretch.from), to: wall(stretch.to), ms: Math.round((stretch.to - stretch.from) / US_PER_MS), running: runningIn(profile, stretch, root) }));
}

/** The stretches of `profile` with no idle sample. PURE. */
function busyIn(profile: CpuProfile): Stretch[] {
  const gaps = gapsOf(profile);
  const stretches: Stretch[] = [];
  for (const [index, gap] of gaps.entries()) note(stretches, gap, gaps[index - 1]);
  return stretches.filter(({ from, to }) => to > from);
}

/** Each sample of `profile` with the gap it ends: a gap between two samples belongs to the sample that ends it. PURE. */
function gapsOf(profile: CpuProfile): Gap[] {
  const idle = new Set(profile.nodes.filter(({ callFrame }) => callFrame.functionName === "(idle)").map(({ id }) => id));
  const { samples = [], timeDeltas = [], startTime } = profile;
  let at = startTime;
  return samples.map((id, index) => ({ isIdle: idle.has(id), from: at, to: (at += timeDeltas[index] ?? 0) }));
}

/** Adds to `stretches` a `gap` that is busy: to the last one when the gap `before` it was busy too. */
function note(stretches: Stretch[], gap: Gap, before: Gap | undefined): void {
  if (gap.isIdle) return;
  if (before?.isIdle === false) Object.assign(stretches.at(-1) as Stretch, { to: gap.to });
  else stretches.push({ from: gap.from, to: gap.to });
}

/** The reading of one `burst` of the run whose `folder`, `holds` and `samples` these are: its calls, and the holds that one of them overlaps. */
function readingOf({ folder, holds, samples }: RunFiles, burst: Burst): BurstReading {
  const { number, isProfiled, isVoid } = burst;
  const calls = placed(burst.calls.map((call) => splitCall(call, recordOf(folder, number, call))));
  const during = holds.filter((hold) => calls.some((call) => isDuring(call, hold)));
  const hasProfile = existsSync(join(folder, `profile-${number}.json`));
  return { number, isProfiled, hasProfile, isVoid, calls, holds: during, boardHostMs: boardHostMsOf(folder, calls), ...saidOf(burst.calls), ...seenIn(samples, spanOf(calls)) };
}

/** From the first of the `calls`' requests to their last, or null when none wrote any. PURE. */
function spanOf(calls: readonly Split[]): Span | null {
  const spans = calls.flatMap(({ span }) => (span === null ? [] : [span]));
  return spans.length === 0 ? null : { from: Math.min(...spans.map(({ from }) => from)), to: Math.max(...spans.map(({ to }) => to)) };
}

/** What the process of call `id` of burst `number` wrote in `folder`, or null when it wrote nothing. */
function recordOf(folder: string, number: number, { id }: CallerCall): ProcessRecord | null {
  const file = join(folder, "calls", `${number}-${id}.json`);
  return existsSync(file) ? read(file) as ProcessRecord : null;
}

/** The `calls` of a burst, each with a span: one whose process wrote nothing, one given up on, was out for the whole burst. PURE. */
function placed(calls: readonly Split[]): Split[] {
  const whole = spanOf(calls);
  return calls.map((call) => ({ ...call, span: call.span ?? whole }));
}

/** The board's own times of `/api/host` in the minute of `folder`'s record that the `calls` began in. */
function boardHostMsOf(folder: string, calls: readonly Split[]): readonly number[] {
  const file = join(folder, "loop-minutes.jsonl");
  const starts = calls.flatMap(({ span }) => (span === null ? [] : [span.from]));
  if (!existsSync(file) || starts.length === 0) return [];
  const minute = parseMinutes(readFileSync(file, "utf8")).find(({ at }) => at >= Math.min(...starts));
  return minute?.forwarded?.["/api/host"] ?? [];
}

function saidOf(calls: readonly CallerCall[]): Pick<BurstReading, "failed" | "latePhrases"> {
  return { failed: calls.filter(({ isOk }) => !isOk).length, latePhrases: calls.reduce((sum, { latePhrases }) => sum + latePhrases, 0) };
}
