import type { DrawKind } from "../../../src/ticket-mode/page-reports/page-draws.types.ts";

/** What the script of `Shell.astro` keeps of this page load, on `globalThis.__atomautDraw`. */
export type DrawWatch = {
  /** `navigation` for a tab that already held the board's answers, which A11-270 promises no skeleton; `drawReportOf` reports a navigation that missed a read as `first-load`. */
  readonly kind: DrawKind;
  /** Whether any frame so far showed a skeleton. */
  skeleton: boolean;
  /** Whether the tab has been hidden, in which no frame is drawn and a time says nothing about drawing. */
  hidden: boolean;
  /** Whether the load's one report is settled: the script stops watching, and no other report is made. */
  readonly sent: boolean;
  /** Settles the load's one report. */
  readonly stop: () => void;
  /** Whether something visible on the page is loading now. */
  readonly busy: () => boolean;
};

/** What was seen of a page load when its draw was over: what the watch kept, and whether a read of the load `missed` the answers the tab kept (`session-cache.ts`'s `wasMissedAtStart`). */
export type DrawSeen = Pick<DrawWatch, "kind" | "skeleton" | "hidden"> & Readonly<{ missed: boolean }>;
