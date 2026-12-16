/**
 * What a page reports of how long it took to draw (HEY-30): what `Shell.astro`'s script watches, when the draw is over, and the report it comes to. PURE, with no DOM and no React.
 *
 * A RUN CANNOT TIME A PAGE OF THE REAL BOARD, since it may not pair a browser or read the key, so the page is the witness. The script in the page's head watches from before the first paint, because the island's
 * static HTML is already the page's skeleton; `use-draw-report.ts` says when the page has drawn, once it has hydrated.
 */
import { DRAW_CAP_MS, type DrawKind, type PageDraw } from "../../../src/ticket-mode/page-draws.ts";
import type { PageName } from "../../../src/ticket-mode/page-reports.ts";

/** What the script of `Shell.astro` keeps of this page load, on `window.__atomautDraw`. */
export type DrawWatch = {
  /** `navigation` for a tab that already held the board's answers, which A11-270 promises no skeleton. */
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

declare global {
  interface Window {
    __atomautDraw?: DrawWatch;
  }
}

/** Whether the draw `watch` watches is over `now` milliseconds after the navigation began: nothing is loading, or the time a report can state has run out. */
export const isDrawOver = (watch: Pick<DrawWatch, "busy">, now: number): boolean => !watch.busy() || now >= DRAW_CAP_MS;

/** The report of the `page` whose draw was over `ms` after its navigation began, from what `watch` saw of it, or null for a tab that was hidden before it drew. */
export function drawReportOf(watch: Pick<DrawWatch, "kind" | "skeleton" | "hidden">, page: PageName, ms: number): PageDraw | null {
  return watch.hidden ? null : { page, kind: watch.kind, ms: Math.min(Math.round(ms), DRAW_CAP_MS), skeleton: watch.skeleton };
}
