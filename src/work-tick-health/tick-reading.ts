/**
 * The tick's reading of its cost file and its wake ledger: the window the record covers, the p50/p95 wall, the slow ticks and the two figures `org-health` prints.
 * It reads and writes no file, so the tick's record and the readers share one measurement.
 */

/** Over this many seconds from the unit starting to the tick ending, the tick is slow. The row names it; 180 is three timer intervals' worth of nobody looking. */
export const TICK_SLOW_SECONDS = 180;

/**
 * The cause the killed-tick order carries. The order spells it as a LITERAL (`cause: "tick-overran"`) because `worker-profile.test.ts` finds the causes a file
 * emits by that text, and a constant it cannot read.
 */
export const TICK_OVERRAN = "tick-overran";
/** The one subject of `tick-overran` that wakes `ceo`: a slow tick carries no order (agent-org#1208). */
export const TICK_KILLED = "tick-killed";

/** The window the record's p50/p95 and table cover: the chairman's two health signals are daily. */
export const TICK_RECORD_WINDOW_MS = 24 * 60 * 60 * 1000;

export const MS_PER_SECOND = 1000;
const WALL_DECIMALS = 1;

export const seconds = (ms: number) => (ms / MS_PER_SECOND).toFixed(WALL_DECIMALS);

export const clock = (ms: number) => new Date(ms).toISOString();

/** The part of a `tick-cost` line the record reads. */
export type CostLine = { at: number; wallMs: number; prestartMs?: number | null; cpuMs: { self: number; children: number }; phases: Record<string, { wallMs: number; cpuMs?: number }> };

/** One slow tick as the table shows it: `startedAt` is when the unit's process began, `wallMs` includes `ExecStartPre`. */
export type SlowTick = { startedAt: number; wallMs: number; cpuMs: number; phase: string; phaseWallMs: number; phaseCpuMs: number | null };
export type TickRecord = { ticks: number; p50Ms: number | null; p95Ms: number | null; slow: SlowTick[] };

/**
 * The wall the limit is judged on: the UNIT's, from systemd starting it to this process ending (`prestartMs` is `ExecStartPre`, which `TimeoutStartSec` counts).
 * @param line the cost line
 */
const wallOf = (line: CostLine) => line.wallMs + (line.prestartMs ?? 0);

/** The subject a `tick-overran` wake carried before the slow case was recorded and not delivered: only the ledger's own old lines still say it. */
const LEGACY_SLOW_SUBJECT = "tick-slow";

/** `tick-overran` wakes in the window by the case they were for: `slow` reads 0 once the slow case is recorded, `killed` is the one case that still wakes. */
export type OverranWakes = { slow: number; killed: number };

/** The two figures the chairman named (a11ign#928), over the record's window: the tick wall p50/p95 and `tick-overran` wakes per day. `wakes` is `null` when no ledger was read. */
export type TickHealth = { windowMs: number; ticks: number; p50Ms: number | null; p95Ms: number | null; slow: number; thresholdSeconds: number; wakes: OverranWakes | null };

/**
 * THE ONE READING BOTH READERS SHARE: `org-health` and the weekly report call this over the same cost file the record's table is drawn from, so the p50/p95 they print are the
 * record's and not a second measurement. `ledgerText` is `null` when the ledger could not be read, which is "not read" and never a zero.
 * @param input @returns the reading
 * @param input.costText the string
 * @param input.ledgerText `ledgerText` is `null` when the ledger could not be read, which is "not read" and never a zero.
 * @param input.now the number
 * @param input.thresholdSeconds the number
 */
export function tickHealthOf({ costText, ledgerText, now, thresholdSeconds = TICK_SLOW_SECONDS }: { costText: string; ledgerText: string | null; now: number; thresholdSeconds?: number; }): TickHealth {
  const record = tickRecordOf(parseCostLines(costText), { now, thresholdSeconds });
  return { windowMs: TICK_RECORD_WINDOW_MS, ticks: record.ticks, p50Ms: record.p50Ms, p95Ms: record.p95Ms, slow: record.slow.length, thresholdSeconds,
    wakes: ledgerText === null ? null : overranWakesOf(ledgerText, { now }) };
}

/**
 * `tick-overran` wakes in the window, from the wake ledger's text (`<epoch ms>\t<causeKey>\t...`, the key being `<session>/<cause>/<subject>-<time>`). A line that is not
 * one is skipped.
 * @param ledgerText the wake ledger's text
 * @param options the instant the window ends and how long it is
 * @param options.now the instant the window ends, in epoch milliseconds
 * @param options.windowMs how long the window is, in milliseconds
 * @returns the wakes
 */
export function overranWakesOf(ledgerText: string, { now, windowMs = TICK_RECORD_WINDOW_MS }: { now: number; windowMs?: number; }): OverranWakes {
  const wakes: OverranWakes = { slow: 0, killed: 0 };
  for (const raw of ledgerText.split("\n")) {
    const wakeCase = overranCaseOf(raw, { now, windowMs });
    if (wakeCase !== null) wakes[wakeCase] += 1;
  }
  return wakes;
}

/**
 * The case a ledger line is a `tick-overran` wake for, or `null` when it is not one inside the window.
 * @param raw one line of the wake ledger
 * @param window the instant the window ends and how long it is
 * @param window.now the instant the window ends, in epoch milliseconds
 * @param window.windowMs how long the window is, in milliseconds
 * @returns the case, or null
 */
function overranCaseOf(raw: string, { now, windowMs }: { now: number; windowMs: number; }): "killed" | "slow" | null {
  const [stamp, key] = raw.split("\t");
  const at = Number(stamp);
  const isOutsideWindow = !key || !Number.isFinite(at) || now - at > windowMs || at > now;
  if (isOutsideWindow) return null;
  const [, cause, subject = ""] = key.split("/");
  if (cause !== TICK_OVERRAN) return null;
  if (subject.startsWith(TICK_KILLED)) return "killed";
  return subject.startsWith(LEGACY_SLOW_SUBJECT) ? "slow" : null;
}

/**
 * THE RECORD OF THE WINDOW ENDING AT `now`: every tick of the cost file inside it for the p50/p95 wall (all ticks, so a slow one is read against the ones that were
 * not), and the ones over the limit for the table. `current` is this tick's own line, which the file may not hold if appending it failed, and is not counted twice.
 * @param lines the cost lines of the file
 * @param at the instant the window ends, and this tick's own line
 * @param at.now the instant the window ends, in epoch milliseconds
 * @param at.thresholdSeconds the limit a slow tick is over
 * @param at.current this tick's own cost line, or null
 * @returns the record
 */
export function tickRecordOf(lines: CostLine[], { now, thresholdSeconds = TICK_SLOW_SECONDS, current = null }: { now: number; thresholdSeconds?: number; current?: CostLine | null; }): TickRecord {
  const seen = new Set<number>();
  const inWindow = [...lines, ...(current === null ? [] : [current])]
    .filter((line) => now - line.at <= TICK_RECORD_WINDOW_MS && !seen.has(line.at) && seen.add(line.at))
    .sort((a, b) => b.at - a.at);
  const walls = inWindow.map(wallOf).sort((a, b) => a - b);
  const slow = inWindow.filter((line) => isSlowTick(line, thresholdSeconds)).map((line): SlowTick => {
    const [phase, took] = Object.entries(line.phases).reduce((longest, entry) => (entry[1].wallMs > longest[1].wallMs ? entry : longest), ["(none)", { wallMs: 0 } as { wallMs: number; cpuMs?: number }]);
    return { startedAt: Math.round(line.at - line.wallMs), wallMs: wallOf(line), cpuMs: line.cpuMs.self + line.cpuMs.children, phase, phaseWallMs: took.wallMs, phaseCpuMs: took.cpuMs ?? null };
  });
  return { ticks: inWindow.length, p50Ms: percentile(walls, 50), p95Ms: percentile(walls, 95), slow };
}

/**
 * Over the limit, not at it.
 * @param line the cost line
 * @param thresholdSeconds the limit, in seconds
 */
export function isSlowTick(line: CostLine, thresholdSeconds: number = TICK_SLOW_SECONDS): boolean {
  return wallOf(line) > thresholdSeconds * MS_PER_SECOND;
}

/**
 * Nearest-rank percentile of an ASCENDING list: the smallest value with at least `percent` percent of the list at or below it. `null` for an empty list, never 0.
 * @param ascending the values, smallest first
 * @param percent 0..100
 */
export function percentile(ascending: number[], percent: number): number | null {
  if (ascending.length === 0) return null;
  return ascending[Math.max(0, Math.ceil((percent / 100) * ascending.length) - 1)];
}

/**
 * The cost file's lines that are cost lines. A line that does not parse or lacks the fields is skipped: the file is cut to its newest half past a size, so its
 * first line may be a fragment, and a record that threw on it would be unwritten for as long as the fragment stayed.
 * @param text the cost file's text
 * @returns the parsed cost lines
 */
export function parseCostLines(text: string): CostLine[] {
  const lines: CostLine[] = [];
  text.split("\n").filter((raw) => raw.trim() !== "").forEach((raw) => {
    const line = parsedCostLine(raw);
    if (line !== null) lines.push(line);
  });
  return lines;
}

/**
 * The cost line a raw line is, or `null` when it does not parse or is not a timed line.
 * @param raw one line of the cost file
 * @returns the cost line, or null
 */
function parsedCostLine(raw: string): CostLine | null {
  try {
    const line: CostLine = JSON.parse(raw);
    return isTimedLine(line) ? line : null;
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // not a cost line
    return null;
  }
}

/**
 * Whether a parsed cost line carries the fields the record reads.
 * @param line the parsed line
 * @returns whether it holds
 */
function isTimedLine(line: CostLine): boolean {
  return Number.isFinite(line?.at) && Number.isFinite(line?.wallMs) && Boolean(line.cpuMs) && typeof line.phases === "object";
}

/**
 * Over the limit at the 95th percentile: more than one tick in twenty ran past it, which is a trend and no longer one slow tick.
 * @param health the reading
 */
export function tickWallIsHigh(health: TickHealth): boolean {
  return health.p95Ms !== null && health.p95Ms > health.thresholdSeconds * MS_PER_SECOND;
}

/**
 * The reading as one line.
 * @param health the reading
 * @returns the text
 */
export function tickHealthLine(health: TickHealth): string {
  const secs = (ms: number | null) => (ms === null ? "n/a" : `${seconds(ms)} s`);
  const hours = health.windowMs / (60 * 60 * MS_PER_SECOND);
  const wakes = health.wakes === null ? "not read (the wake ledger could not be read)" : `slow ${health.wakes.slow}, killed ${health.wakes.killed}`;
  return `tick wall over ${health.ticks} tick${health.ticks === 1 ? "" : "s"} in ${hours} h: p50 ${secs(health.p50Ms)}, p95 ${secs(health.p95Ms)} (limit ${health.thresholdSeconds} s; ${health.slow} over it, `
    + `recorded on the standing row and waking nobody); tick-overran wakes per day: ${wakes}`;
}
