/**
 * What every retro read goes through: the one `gh` read and its tally, the window those reads cover, and the memory and budget one tick keeps of them.
 */
import { READ_TIMEOUT_MS } from "../readings/dora.ts";
import type { AdmitOptions, FreshReadsOptions, GhRead, ReadClass, ReadOf, RetroReads, TallyEntry } from "./retro-read-seams.types.ts";
import { rows } from "../plugins/rows.ts";

/** The window every number covers. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The connection readers take a `run` that answers text; this file's seam answers parsed JSON and `null` for a refusal, so the text is its re-serialisation and a refusal is a
 * THROW, the reader's own "could not read" (the cause is not narrated per read, as `ghJson` says).
 * @param read @returns {(args: string[]) => string}
 */
export const runThrough = (read: GhRead) => (arguments_: string[]): string => {
  const answer = read(arguments_);
  if (answer === null) throw new Error("the read was refused");
  return JSON.stringify(answer);
};

/**
 * THE RETRO READS (agent-org#1081): how many reads of each class this process made, and the seconds they took, for the one line each due tick prints. Counted where the
 * reads are MADE (`ghJson` for `pages` and `lists`, `readFileAt` for `contents`), so a test's fake is not counted. `resetRetroTally` starts a tick's count.
 */
export const RETRO_TALLY: Record<ReadClass, TallyEntry> = { pages: { n: 0, ms: 0 }, lists: { n: 0, ms: 0 }, contents: { n: 0, ms: 0 } };

/**
 * A refused read, or one that hangs past `READ_TIMEOUT_MS`, is `null`; its cause is not narrated per read.
 * @param arguments_ the arguments of the `gh` call
 * @returns the parsed answer, `null` when refused
 */
export function ghJson(arguments_: string[]): any[] | null {
  return tallied(arguments_[0] === "api" && arguments_[1] === "graphql" ? "pages" : "lists", () => {
    try {
      return JSON.parse(rows().runnerWith({ maxBuffer: 64 * 1024 * 1024, timeoutMs: READ_TIMEOUT_MS, echo: false })(arguments_));
    } catch {
      return null;
    }
  });
}

export function tallied<T>(kind: ReadClass, read: ReadOf<T>): T {
  const began = performance.now();
  try {
    return read();
  } finally {
    RETRO_TALLY[kind].n += 1;
    RETRO_TALLY[kind].ms += performance.now() - began;
  }
}

/**
 * @template T
 * @param read the read to attempt, which may throw
 * @returns `null` for a refused read (a declaration that will not parse included)
 */
export function attemptDora<T>(read: ReadOf<T>): T | null {
  try { return read(); } catch { return null; }
}

/**
 * A memory for this tick: an empty one (a manual run's, which writes nothing, a test's, and the one a tick starts from when the state entry is missing or
 * unreadable), or one holding copies of the `kept` marks and contents the state entry held.
 * @param options an unreadable state entry, and the marks and contents to start from
 * @param options.unreadable whether the state entry could not be read
 * @param options.kept the marks and contents the state entry held
 */
export function freshRetroReads({ unreadable = false, kept = { marks: {}, contents: {} } }: FreshReadsOptions = {}): RetroReads {
  const marks = { ...kept.marks };
  const contents = { ...kept.contents };
  return {
    marks, contents, unreadable, walked: new Set(), used: new Set(), fullReads: [],
    holdMark: (key, mark) => { marks[key] = mark; },
    holdText: (key, text) => { contents[key] = text; },
  };
}

/**
 * ONE ITEM OF THE CLASS BEING READ (agent-org#1089): `false` once this tick's budget has passed, and the item is counted as refused. `cached` items are counted and admitted,
 * since a kept text is no read. Outside `readRetroClasses` there is no budget and every item is admitted.
 * @param memory this tick's memory of the reads
 * @param options the item's own facts
 * @param options.isCached whether the item is a text the memory already holds
 */
export function isItemAdmitted(memory: RetroReads, { isCached = false }: AdmitOptions = {}): boolean {
  const budget = memory.budget;
  if (budget === undefined) return true;
  budget.items += 1;
  if (isCached || !budget.past()) return true;
  budget.refused += 1;
  return false;
}
