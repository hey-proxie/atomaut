/**
 * What a page reports of how long it took to draw (HEY-30): what `Shell.astro`'s script watches, when the draw is over, and the report it comes to. PURE, with no DOM and no React.
 *
 * A RUN CANNOT TIME A PAGE OF THE REAL BOARD, since it may not pair a browser or read the key, so the page is the witness. The script in the page's head watches from before the first paint, because the island's
 * static HTML is already the page's skeleton; `use-draw-report.ts` says when the page has drawn, once it has hydrated.
 */
import { DRAW_CAP_MS } from "../../../src/ticket-mode/page-reports/page-draws.ts";
import type { DrawKind, PageDraw } from "../../../src/ticket-mode/page-reports/page-draws.types.ts";
import type { PageName } from "../../../src/ticket-mode/page-reports/page-reports.ts";
import type { DrawSeen, DrawWatch } from "./draw-report.types.ts";

declare global {
  var __atomautDraw: DrawWatch | undefined;
}

/** Whether the draw `watch` watches is over `now` milliseconds after the navigation began: nothing is loading, or the time a report can state has run out. */
export const isDrawOver = (watch: Pick<DrawWatch, "busy">, now: number): boolean => !watch.busy() || now >= DRAW_CAP_MS;

/**
 * The kind a `seen` draw reports (HEY-215): a `navigation` that showed a skeleton while a read started with nothing kept drew something the tab had not held, so it is a `first-load`. A navigation that
 * showed a skeleton with every read kept stays one, so a real A11-270 regression still fails doctor's row.
 */
const kindOf = (seen: DrawSeen): DrawKind => (seen.kind === "navigation" && seen.skeleton && seen.missed ? "first-load" : seen.kind);

/** The report of the `page` whose draw was over `ms` after its navigation began, from what was `seen` of it, or null for a tab that was hidden before it drew. */
export function drawReportOf(seen: DrawSeen, page: PageName, ms: number): PageDraw | null {
  return seen.hidden ? null : { page, kind: kindOf(seen), ms: Math.min(Math.round(ms), DRAW_CAP_MS), skeleton: seen.skeleton };
}
