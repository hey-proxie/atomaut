/**
 * What every retro read goes through: the one `gh` read and its tally, the window those reads cover, and the memory and budget one tick keeps of them.
 */
import { READ_TIMEOUT_MS } from "../readings/dora.ts";
import { rows } from "../plugins/rows.ts";

/** The window every number covers. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The connection readers take a `run` that answers text; this file's seam answers parsed JSON and `null` for a refusal, so the text is its re-serialisation and a refusal is a
 * THROW, the reader's own "could not read" (the cause is not narrated per read, as `ghJson` says).
 * @param read @returns {(args: string[]) => string}
 */
export const runThrough = (read: (args: string[]) => any) => (args: string[]): string => {
  const answer = read(args);
  if (answer === null) throw new Error("the read was refused");
  return JSON.stringify(answer);
};

/**
 * THE RETRO READS (agent-org#1081): how many reads of each class this process made, and the seconds they took, for the one line each due tick prints. Counted where the
 * reads are MADE (`ghJson` for `pages` and `lists`, `readFileAt` for `contents`), so a test's fake is not counted. `resetRetroTally` starts a tick's count.
 */
export type ReadClass = "pages" | "lists" | "contents";
export const RETRO_TALLY: Record<ReadClass, { n: number; ms: number; }> = { pages: { n: 0, ms: 0 }, lists: { n: 0, ms: 0 }, contents: { n: 0, ms: 0 } };

/**
 * A refused read, or one that hangs past `READ_TIMEOUT_MS`, is `null`; its cause is not narrated per read.
 * @param args the arguments of the `gh` call
 * @returns the parsed answer, `null` when refused
 */
export function ghJson(args: string[]): any[] | null {
  return tallied(args[0] === "api" && args[1] === "graphql" ? "pages" : "lists", () => {
    try {
      return JSON.parse(rows().runnerWith({ maxBuffer: 64 * 1024 * 1024, timeoutMs: READ_TIMEOUT_MS, echo: false })(args));
    } catch {
      return null;
    }
  });
}

export function tallied<T>(kind: ReadClass, read: () => T): T {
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
export function attemptDora<T>(read: () => T): T | null {
  try { return read(); } catch { return null; }
}

/**
 * THE RETRO'S MEMORY OF ITS MERGED READS AND ACCEPTANCE FILES (agent-org#1081), kept in the state entry (`RETRO_READS_FILE`) by the gate's daily pass only.
 * `marks`: per `repo|select`, the merged rows the last walk left and the newest `updatedAt` it saw; a later walk reads only the pages above that mark.
 * `contents`: per `repo|path|oid`, an acceptance file's text AT ITS MERGE COMMIT, which cannot change, so it is read once. Open pull requests are never cached.
 * `walked`, `used` and `fullReads` belong to THIS tick: a key walked already reads no page, a key touched is kept, and a repository read in full is named in the line.
 */
type MergedMark = { updatedAt: string; rows: Record<string, unknown>[]; };
/**
 * `keep` is set by `readRetroReads` (the daily pass only) and writes the memory as it is read (agent-org#1089): a cut gate leaves what it read for the next tick.
 * `budget` is the class being read this tick, set by `readRetroClasses` and never by a manual run (`ClassBudget`).
 * `holdMark` and `holdText` put a mark or a text in `marks` or `contents`, the only writes a reader makes to them.
 */
export type RetroReads = {
  marks: Record<string, MergedMark>; contents: Record<string, string>; unreadable: boolean;
  walked: Set<string>; used: Set<string>; fullReads: string[]; keep?: () => void; budget?: ClassBudget;
  holdMark: (key: string, mark: MergedMark) => void; holdText: (key: string, text: string) => void;
};

/**
 * A class's own budget this tick (agent-org#1089): `past()` is true once the tick has spent `RETRO_TICK_BUDGET_MS`. Each item the class reaches
 * (`acceptanceOf`, `readNamingPrs`) counts in `items`; an item it reaches past the budget is not read, counts in `refused`, and reads as `null` (`unknown`).
 */
export type ClassBudget = { past: () => boolean; items: number; refused: number; };

/**
 * A memory for this tick: an empty one (a manual run's, which writes nothing, a test's, and the one a tick starts from when the state entry is missing or
 * unreadable), or one holding copies of the `kept` marks and contents the state entry held.
 * @param options an unreadable state entry, and the marks and contents to start from
 * @param options.unreadable whether the state entry could not be read
 * @param options.kept the marks and contents the state entry held
 */
export function freshRetroReads({ unreadable = false, kept = { marks: {}, contents: {} } }: { unreadable?: boolean; kept?: Pick<RetroReads, "marks" | "contents">; } = {}): RetroReads {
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
 * @param options.cached whether the item is a text the memory already holds
 */
export function admitItem(memory: RetroReads, { cached = false }: { cached?: boolean; } = {}): boolean {
  const budget = memory.budget;
  if (budget === undefined) return true;
  budget.items += 1;
  if (cached || !budget.past()) return true;
  budget.refused += 1;
  return false;
}
