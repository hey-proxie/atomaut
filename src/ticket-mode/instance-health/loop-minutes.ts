// @ts-check
/**
 * What the request thread measured each minute, kept in a file in the board's state (HEY-28): its loop's p99, the runs live then and how long each page read took.
 *
 * THE DOCTOR READS THE HOUR FROM THIS FILE, SO IT NEEDS NO KEY. `/api/health` answers only to the board's key, which a run is refused (A11-250), and it holds nothing across a restart. `atomaut doctor` reads these
 * lines instead (`install/doctor/doctor-loop.ts`), and the board closes a window over its rows.
 *
 * THE `loop-hour` CHECK READS TWO MORE FIELDS (HEY-42): the board thread's rolling hour figure as of the minute, and the reads forwarded to that thread. A forwarded read waits on the board thread, which the
 * doctor's 200 ms bound does not cover, so those are kept apart from `reads`.
 *
 * A READ'S TIME IS SPLIT (HEY-402). `reads` is how long a person waited. `own` is what of it the board itself spent, which the doctor judges, and `trackerWaits` is the rest, a wait on Linear
 * (`outside-calls/tracker-wait.ts`). The two are separate lists by path: nothing pairs them with `reads` by position.
 *
 * ONLY THE REQUEST THREAD WRITES IT, so every call here is `node:fs/promises`: that thread holds no request on a synchronous one (`request-thread-guard.test.ts`).
 */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Each read's durations in ms, by path. */
export type ReadDurations = Readonly<Record<string, readonly number[]>>;

/**
 * One minute of the request thread: when it ended (ms since the epoch), its loop's p99 over it, the runs live at its end, and each duration in ms of the page reads it answered itself (`reads`) and of those it
 * forwarded to the board thread (`forwarded`), by path. `boardHourP99Ms` is the board thread's p99 over its last hour as this thread last heard it, null when it had heard none. `own` is the board's own time of each
 * read in `reads`, and `trackerWaits` each wait on the tracker above zero. A minute written before HEY-42 has neither `boardHourP99Ms` nor `forwarded`, and one written before HEY-402 neither of the last two.
 */
export type LoopMinute = Readonly<{ at: number; p99Ms: number; live: number; reads: ReadDurations; boardHourP99Ms?: number | null; forwarded?: ReadDurations;
  own?: ReadDurations; trackerWaits?: ReadDurations }>;

/** The most durations a minute keeps of one path: past it the longest are kept, so a percentile over them is never lower than over all. */
export const READS_A_ROUTE = 2000;
/** A file of more lines than this is cut to its newest {@link TRIM_TO_LINES}. */
export const TRIM_ABOVE_LINES = 240;
/** How many minutes a cut file keeps: two hours, of which the doctor reads one. */
export const TRIM_TO_LINES = 120;

/** Where the minutes of the instance whose state is in `stateDir` are kept. PURE. */
export const loopMinutesPath = (stateDir: string): string => join(stateDir, "loop-minutes.jsonl");

/** The minutes the file's `text` holds. A line that does not parse or is no minute is skipped: a write cut short leaves one. PURE. */
export function parseMinutes(text: string): LoopMinute[] {
  return linesOf(text).flatMap(minuteOfLine);
}

const linesOf = (text: string): string[] => text.split("\n").filter((line) => line !== "");

/** The minute a `line` holds, as a one-item list, or none. PURE. */
function minuteOfLine(line: string): LoopMinute[] {
  try {
    const value: unknown = JSON.parse(line);
    return isMinute(value) ? [value] : [];
  } catch {
    return [];
  }
}

/** Whether a parsed `value` is a minute. PURE. */
function isMinute(value: unknown): value is LoopMinute {
  const minute = value as Partial<LoopMinute> | null;
  return [minute?.at, minute?.p99Ms, minute?.live].every(Number.isFinite) && isReads(minute?.reads) && hasLaterFields(minute as Partial<LoopMinute>);
}

/** Whether the fields an older line lacks, `boardHourP99Ms`, `forwarded`, `own` and `trackerWaits`, are each absent or of their type. PURE. */
const hasLaterFields = ({ boardHourP99Ms = null, forwarded = {}, own = {}, trackerWaits = {} }: Partial<LoopMinute>): boolean =>
  (boardHourP99Ms === null || Number.isFinite(boardHourP99Ms)) && [forwarded, own, trackerWaits].every(isReads);

/** Whether a parsed `reads` is durations by path. PURE. */
const isReads = (reads: unknown): boolean => typeof reads === "object" && reads !== null && Object.values(reads).every(isDurations);

const isDurations = (value: unknown): boolean => Array.isArray(value) && value.every((each) => Number.isFinite(each));

/**
 * The name a read of `path` with `query` is timed under. A forced re-check of the plugins (`?check`, A11-270) runs their programs for a person who asks once the page is open, so `loop-hour` (HEY-42) is not to
 * judge it as the page's read. PURE.
 */
export const timedAs = (path: string, query: URLSearchParams): string => (query.has("check") ? `${path}?check` : path);

/** The route that `name`, what a read is timed under ({@link timedAs}), is a read of: the doctor's rows count a forced re-check with its route. PURE. */
export const routeOf = (name: string): string => name.split("?")[0];

export type LoopRecorder = Readonly<{
  /** A page read of `route` that took `ms`, of which the board itself spent `ownMs` (all of it unless said), the rest a wait on the tracker, counted in the minute under way. */
  read: (route: string, ms: number, ownMs?: number) => void;
  /** A read of `route` the board thread answered, which took `ms`, counted in the minute under way. */
  forwarded: (route: string, ms: number) => void;
  /** Ends the minute under way with the loop's reading of it, and writes it. Never rejects. */
  minute: (reading: Readonly<{ at: number; p99Ms: number }>) => Promise<void>;
}>;

export type LoopRecorderDeps = Readonly<{
  path: string;
  /** How many runs are live now. */
  live: () => number;
  /** The board thread's p99 over its last hour, or null when none has been heard. */
  boardHourP99Ms?: () => number | null;
  err?: (line: string) => void;
}>;

/** Keeps the reads of the minute under way, and appends each finished minute to the file at `path`, saying a failed write to `err`. `live` counts the runs live as a minute ends, and `boardHourP99Ms` gives the board's hour figure. */
export function createLoopRecorder({ path, live, boardHourP99Ms = () => null, err = (line) => process.stderr.write(line) }: LoopRecorderDeps): LoopRecorder {
  const reads = splitTally();
  const forwarded = readTally();
  const write = minuteWriter(path, err);
  return {
    read: reads.add,
    forwarded: forwarded.add,
    minute: ({ at, p99Ms }) => write({ at, p99Ms, live: live(), ...reads.take(), boardHourP99Ms: boardHourP99Ms(), forwarded: forwarded.take() }),
  };
}

type Tally = Readonly<{ add: LoopRecorder["forwarded"]; take: () => ReadDurations }>;

type SplitReads = Readonly<{ reads: ReadDurations; own: ReadDurations; trackerWaits: ReadDurations }>;

/** The reads this thread answered since the last `take`: each whole duration, the board's own time of it, and each wait on the tracker above zero. */
function splitTally(): Readonly<{ add: LoopRecorder["read"]; take: () => SplitReads }> {
  const [reads, own, waits] = [readTally(), readTally(), readTally()];
  return {
    add: (route, ms, ownMs = ms) => {
      reads.add(route, ms);
      own.add(route, ownMs);
      addWait(waits, route, ms - ownMs);
    },
    take: () => ({ reads: reads.take(), own: own.take(), trackerWaits: waits.take() }),
  };
}

/** Counts in `waits` a read of `route` that waited `ms` on the tracker, unless it did not wait 0.1 ms. */
function addWait(waits: Tally, route: string, ms: number): void {
  if (tenths(ms) > 0) waits.add(route, ms);
}

/** The reads counted since the last `take`, which answers each path's longest and starts again. */
function readTally(): Tally {
  const reads = new Map<string, number[]>();
  return {
    add: (route, ms) => addRead(reads, route, ms),
    take: () => {
      const taken = longestByRoute(reads);
      reads.clear();
      return taken;
    },
  };
}

/** Adds a read of `route` that took `ms`, to 0.1 ms, to `reads`. */
function addRead(reads: Map<string, number[]>, route: string, ms: number): void {
  const durations = reads.get(route) ?? [];
  durations.push(tenths(ms));
  reads.set(route, durations);
}

/** `ms` to 0.1 ms. PURE. */
const tenths = (ms: number): number => Math.round(ms * 10) / 10;

/** The minute's `reads`, each path's cut to its longest {@link READS_A_ROUTE}. PURE. */
const longestByRoute = (reads: ReadonlyMap<string, number[]>): ReadDurations => Object.fromEntries([...reads].map(([route, durations]) => [route, longest(durations)]));

const longest = (durations: readonly number[]): readonly number[] => (durations.length <= READS_A_ROUTE ? durations : [...durations].sort((a, b) => b - a).slice(0, READS_A_ROUTE));

/**
 * Appends one minute after another to the file at `path`, so a slow write is not cut across by the next minute's. A write that fails is said to `err` once, until one works again. Never rejects.
 */
function minuteWriter(path: string, err: (line: string) => void): (minute: LoopMinute) => Promise<void> {
  const append = minuteAppender(path);
  const failures = sayOnce((cause) => err(`ticket:serve: the minute's readings could not be written to ${path}: ${String((cause as Error)?.message ?? cause)}\n`));
  let writing = Promise.resolve();
  return (minute) => {
    writing = writing.then(() => append(minute)).then(failures.over, failures.failed);
    return writing;
  };
}

/** Tells `say` the first of a run of failures, and nothing more until the run is `over`. */
function sayOnce(say: (cause: unknown) => void): Readonly<{ failed: (cause: unknown) => void; over: () => void }> {
  let failing = false;
  return {
    failed: (cause) => {
      if (!failing) say(cause);
      failing = true;
    },
    over: () => { failing = false; },
  };
}

/**
 * Appends a minute to the file at `path` and cuts the file when it is long. It counts the file's lines, and has none until the file is made ready: before the first minute, and again after a failure, which may have left
 * a line cut short.
 */
function minuteAppender(path: string): (minute: LoopMinute) => Promise<void> {
  let lines: number | null = null;
  const append = async (minute: LoopMinute): Promise<void> => {
    lines ??= await prepare(path);
    await appendFile(path, `${JSON.stringify(minute)}\n`);
    lines = await trimmed(path, lines + 1);
  };
  return (minute) => append(minute).catch((cause: unknown) => {
    lines = null;
    throw cause;
  });
}

/** Makes the file at `path` ready to be appended to, and answers how many lines it holds. A line cut short is ended, so the next minute does not join it. */
async function prepare(path: string): Promise<number> {
  await mkdir(dirname(path), { recursive: true });
  const text = await readFile(path, "utf8").catch(emptyWhenMissing);
  if (text !== "" && !text.endsWith("\n")) await appendFile(path, "\n");
  return linesOf(text).length;
}

/** "" for a file that is not there; any other `err` is thrown on. */
function emptyWhenMissing(err: NodeJS.ErrnoException): string {
  if (err.code === "ENOENT") return "";
  throw err;
}

/** Cuts the file at `path`, of `lines` lines, to its newest {@link TRIM_TO_LINES} when it is long, by a rename, so a reader never sees half of it. Answers the lines it now holds. */
async function trimmed(path: string, lines: number): Promise<number> {
  if (lines <= TRIM_ABOVE_LINES) return lines;
  const kept = linesOf(await readFile(path, "utf8")).slice(-TRIM_TO_LINES);
  await writeFile(`${path}.tmp`, `${kept.join("\n")}\n`);
  await rename(`${path}.tmp`, path);
  return kept.length;
}
