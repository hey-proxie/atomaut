/**
 * What the copies of a break check use (HEY-533), read from each copy's own scope. A copy's demand is its CPU time and the time it stalled on CPU or disk, over the time passed: without the stalls, a copy that a busy
 * host starves would look as if it waited, and more copies would make that worse.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { heldBytes } from "../../ticket-mode/host-pressure/sample.ts";
import type { CopyRun, CopySeen, Ending, Look, Noting, ReadAt, ReadCopy, Reading, Running, Stalls, UseSetup } from "./copy-use.types.ts";

/** A look this much after its time came from a process that was stopped, as the board freezes a run (`pause.ts`). */
const LATE_MS = 2500;
const NOT_SEEN: CopyRun = { overMs: 0, waitedMs: 0, stalledMs: 0, mostBytes: 0 };

/** The reading of the scopes under the cgroup directory `slice`, which the file system of `/sys/fs/cgroup` holds. */
export const readCopyUnder = (slice: string): ReadCopy => async (scope) => {
  const read = await attemptAsync(() => Promise.all(["cpu.stat", "cpu.pressure", "io.pressure", "memory.current", "memory.stat"].map((file) => readFile(join(slice, scope, file), "utf8"))));
  return read.ok ? readingOf(read.value) : null;
};

/** What the five files say, `cpu`, `cpuPressure`, `ioPressure`, `current` and `stat` in the order `readCopyUnder` reads them; null when one of them does not say it. PURE. */
export function readingOf([cpu, cpuPressure, ioPressure, current, stat]: readonly string[]): Reading | null {
  const cpuMicros = numberIn(cpu, /^usage_usec (\d+)$/m);
  const stalls = stallsIn(cpuPressure, ioPressure);
  const charged = numberIn(current, /^(\d+)/);
  if (cpuMicros === null || charged === null || stalls === null) return null;
  return { cpuMicros, ...stalls, heldBytes: heldBytes(charged, stat) };
}

/** The stalls that `cpuPressure` and `ioPressure` count, or null when one of them does not say it. */
function stallsIn(cpuPressure: string, ioPressure: string): Stalls | null {
  const cpuStallMicros = stallIn(cpuPressure);
  const ioStallMicros = stallIn(ioPressure);
  return cpuStallMicros === null || ioStallMicros === null ? null : { cpuStallMicros, ioStallMicros };
}

const stallIn = (pressure: string): number | null => numberIn(pressure, /^some .*\btotal=(\d+)$/m);

function numberIn(text: string, pattern: RegExp): number | null {
  const found = pattern.exec(text)?.[1];
  return found === undefined ? null : Number(found);
}

/** The copies that run, and what each was seen to use. */
export class CopyUse {
  readonly #setup: UseSetup;
  readonly #running = new Map<string, Running>();
  #lastLookAt: number | undefined;
  /** The most memory a copy that has ended was seen to hold, but for one its memory limit stopped. */
  #mostEnded = 0;

  constructor(setup: UseSetup) {
    this.#setup = setup;
  }

  started(scope: string): void {
    const at = this.#setup.now();
    this.#running.set(scope, { since: at, at, work: 0, seen: NOT_SEEN });
  }

  /** What the copy in `scope` came to by its last look; it runs no more. What it held is forgotten when `isMemoryStopped`: its memory limit stopped it. */
  ended(scope: string, { isMemoryStopped }: Ending): CopyRun {
    const seen = this.#running.get(scope)?.seen ?? NOT_SEEN;
    this.#running.delete(scope);
    if (!isMemoryStopped) this.#mostEnded = Math.max(this.#mostEnded, seen.mostBytes);
    return seen;
  }

  /** The most memory any copy was seen to hold. */
  get mostBytes(): number {
    return Math.max(this.#mostEnded, ...this.#running.values().map(({ seen }) => seen.mostBytes));
  }

  /** What the running copies use since the last look, or since their start; null when this look came so late that break-check was stopped, which says nothing. */
  async look(): Promise<Look | null> {
    const at = this.#setup.now();
    const late = this.#lastLookAt === undefined ? 0 : at - this.#lastLookAt - this.#setup.everyMs;
    this.#lastLookAt = at;
    const scopes = this.#running.keys().toArray();
    const readings = await Promise.all(scopes.map((scope) => this.#setup.read(scope)));
    const seen = scopes.flatMap((scope, index) => this.#noted(scope, readings[index], { at, stopped: late > LATE_MS ? late : 0 }));
    if (late > LATE_MS) return null;
    return { scopes: seen.map(({ scope }) => scope), demand: sumOf(seen.map(({ demand }) => demand)), bytes: sumOf(seen.map(({ bytes }) => bytes)) };
  }

  /** Note the `reading` of the copy in `scope`, made at `at` after break-check was `stopped` that long, and say its demand and what it holds; none for a copy that ended while it was read. One that cannot be read asks for a whole core. */
  #noted(scope: string, reading: Reading | null, { at, stopped }: Noting): CopySeen[] {
    const before = this.#running.get(scope);
    if (before === undefined) return [];
    const copy = { ...before, since: Math.min(at, before.since + stopped) };
    const { demand, next } = reading === null ? { demand: 1, next: copy } : readAt(copy, reading, at);
    this.#running.set(scope, next);
    return [{ scope, demand, bytes: reading?.heldBytes ?? copy.seen.mostBytes }];
  }
}

/** The cores `copy` asked for between its last reading and `reading`, made at `at`, and the copy with that reading as its last. */
function readAt(copy: Running, reading: Reading, at: number): ReadAt {
  const work = reading.cpuMicros + reading.cpuStallMicros + reading.ioStallMicros;
  const demand = (work - copy.work) / (Math.max(1, at - copy.at) * 1000);
  const overMs = at - copy.since;
  const stalledMs = (reading.cpuStallMicros + reading.ioStallMicros) / 1000;
  const seen = { overMs, waitedMs: Math.max(0, overMs - work / 1000), stalledMs, mostBytes: Math.max(copy.seen.mostBytes, reading.heldBytes) };
  return { demand, next: { since: copy.since, at, work, seen } };
}

const sumOf = (numbers: readonly number[]): number => numbers.reduce((sum, each) => sum + each, 0);
