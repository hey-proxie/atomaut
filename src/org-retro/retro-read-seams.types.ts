/** The kinds of `gh` read the retro tallies: the GraphQL pages, the lists, and the file contents. */
export type ReadClass = "pages" | "lists" | "contents";

/**
 * One merged-rows mark the retro keeps for a `repo|select` key: the newest `updatedAt` the last walk saw, and the merged rows it left.
 */
export type MergedMark = { updatedAt: string; rows: Record<string, unknown>[]; };

/**
 * THE RETRO'S MEMORY OF ITS MERGED READS AND ACCEPTANCE FILES (agent-org#1081), kept in the state entry (`RETRO_READS_FILE`) by the gate's daily pass only.
 * `marks`: per `repo|select`, the merged rows the last walk left and the newest `updatedAt` it saw; a later walk reads only the pages above that mark.
 * `contents`: per `repo|path|oid`, an acceptance file's text AT ITS MERGE COMMIT, which cannot change, so it is read once. Open pull requests are never cached.
 * `walked`, `used` and `fullReads` belong to THIS tick: a key walked already reads no page, a key touched is kept, and a repository read in full is named in the line.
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

/** The tally of one class of read: how many were made and the milliseconds they took. */
export type TallyEntry = { n: number; ms: number; };

/** The `gh` read seam: the arguments of a call in, the parsed answer out (`null` when refused). */
export type GhRead = (arguments_: string[]) => any;

/** A read that may throw, answering with its value. */
export type ReadOf<T> = () => T;

/** The options of `freshRetroReads`: whether the state entry was unreadable, and the marks and contents to start from. */
export type FreshReadsOptions = { unreadable?: boolean; kept?: Pick<RetroReads, "marks" | "contents">; };

/** The options of `isItemAdmitted`: whether the item is a text the memory already holds. */
export type AdmitOptions = { isCached?: boolean; };
