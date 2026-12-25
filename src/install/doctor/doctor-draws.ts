// @ts-check
/**
 * The doctor's "page draws" row (HEY-30), from the draw times the board's own pages reported (`ticket-mode/page-reports/page-draws.ts`). PURE over the file's text and the clock.
 *
 * THE BUDGET IS A11-270'S: in the last hour every page's first loads have a p95 of 1000 ms or less, and no navigation showed a skeleton.
 *
 * AN HOUR WITH NO REPORT PRINTS NO SUCH ROW. The board's `doctor` window reads a missing row as a source it could not read, so an hour in which no page was open is never a pass. A "draw-report hour" row says why
 * it is missing; its name does not hold "page draws", since the window finds a row by its name.
 *
 * A FAILING ROW SAYS WHEN ITS LATEST FAILING REPORT ARRIVED (`at`), so a window that has just begun does not fail on reports from before it.
 */
import { clock, counted, nearestRank } from "../../lib/reading-words.ts";
import { parseDraws } from "../../ticket-mode/page-reports/page-draws.ts";
import type { StoredDraw } from "../../ticket-mode/page-reports/page-draws.types.ts";
import type { PageName } from "../../ticket-mode/page-reports/page-reports.ts";
import type { Check } from "./rows/check-row.ts";

const HOUR_MS = 60 * 60_000;
/** A page whose first loads have a p95 over this fails the row. */
const BUDGET_MS = 1000;
/** How many pages after the slowest the row names. */
const OTHER_PAGES = 3;
const ROW = "page draws";

/** A page and the p95 of its first loads. */
type SlowPage = Readonly<{ page: PageName; p95: number }>;

/** The row over the hour before `now`, or why it is not there. `text` is the file at `path`, null when it cannot be read. PURE. */
export function drawRows(text: string | null, now: number, path: string): Check[] {
  if (text === null) return [unmeasured(`no draw record at ${path} yet`)];
  const hour = parseDraws(text).filter((draw) => draw.at > now - HOUR_MS && draw.at <= now);
  return [hour.length === 0 ? unmeasured("no page reported a draw in the last hour, so page draws are not measured") : pageDrawsRow(hour)];
}

/** The row that says `why` the draws row is missing. PURE. */
const unmeasured = (why: string): Check => ({ name: "draw-report hour", ok: true, warning: true, detail: why, fix: "nothing to do: the row is read again once a paired page has drawn" });

/** The row over the draws of one `hour`, which holds at least one. PURE. */
function pageDrawsRow(hour: readonly StoredDraw[]): Check {
  const firstLoads = hour.filter((draw) => draw.kind === "first-load");
  const pages = slowestPages(firstLoads);
  const overBudget = pages.filter(({ p95 }) => p95 > BUDGET_MS);
  const skeletons = hour.filter((draw) => draw.kind === "navigation" && draw.skeleton);
  if (overBudget.length === 0 && skeletons.length === 0) return { name: ROW, ok: true, detail: withinWords(pages, { firstLoads: firstLoads.length, navigations: hour.length - firstLoads.length }), fix: null };
  const slowLoads = firstLoads.filter((draw) => draw.ms > BUDGET_MS && overBudget.some(({ page }) => page === draw.page));
  return failingRow([...overBudget.map(overWords), ...skeletonWords(skeletons)], [...slowLoads, ...skeletons]);
}

/** The row that says each of the `failures`, as of the latest of the `reports` that failed it. PURE. */
const failingRow = (failures: readonly string[], reports: readonly StoredDraw[]): Check => ({
  name: ROW,
  ok: false,
  detail: failures.join("; "),
  fix: "the page draws over budget or shows a skeleton after the first load: file a ticket naming the page (A11-270's budget)",
  at: Math.max(...reports.map((draw) => draw.at)),
});

/** What the row says of a `slow` page, one over budget. PURE. */
const overWords = (slow: SlowPage): string => `${slow.page} first-load p95 ${slow.p95} ms is over ${BUDGET_MS} ms`;

/** Each page of `firstLoads` with its p95, the slowest first. PURE. */
function slowestPages(firstLoads: readonly StoredDraw[]): SlowPage[] {
  const times = new Map<PageName, number[]>();
  for (const { page, ms } of firstLoads) times.set(page, [...(times.get(page) ?? []), ms]);
  return [...times].map(([page, ms]) => ({ page, p95: nearestRank(ms, 0.95) })).sort((a, b) => b.p95 - a.p95);
}

/** What a row within budget says: the slowest of `pages` and the few after it, and how many first loads and navigations the `counts` hold. PURE. */
function withinWords(pages: readonly SlowPage[], counts: Readonly<{ firstLoads: number; navigations: number }>): string {
  const [slowest, ...rest] = pages;
  const others = rest.slice(0, OTHER_PAGES).map(({ page, p95 }) => `${page} ${p95} ms`).join(", ");
  const slowestWords = slowest === undefined ? "" : `slowest first load ${slowest.page} p95 ${slowest.p95} ms${others === "" ? "" : ` (${others})`}, `;
  return `${slowestWords}${counted(counts.firstLoads, "first load")} and ${counted(counts.navigations, "navigation")} in the last hour, no navigation showed a skeleton`;
}

/** One clause for each page a navigation to it showed a skeleton (`skeletons`), with the time of the latest, the latest page first. PURE. */
function skeletonWords(skeletons: readonly StoredDraw[]): string[] {
  const latest = new Map<PageName, number>();
  for (const { page, at } of skeletons.toSorted((a, b) => a.at - b.at)) latest.set(page, at);
  return [...latest].sort(([, a], [, b]) => b - a).map(([page, at]) => `a navigation to ${page} showed a skeleton at ${clock(at)}`);
}
