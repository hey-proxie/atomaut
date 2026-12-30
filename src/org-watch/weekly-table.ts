/**
 * The weekly table: the metrics declared once, the figure each one carries, and how a row is rendered.
 */

import type { Figure, FigureFields, MainColourReading, MetricRow, RedHoursFigure } from "../org-health/org-watch.types.ts";
import type { redWindows } from "./main-colour-reading.ts";
import { RUNS_PAGE_SIZE } from "./main-colour-reading.ts";

/**
 * THE TABLE'S ROWS, DECLARED ONCE -- the baseline, the target, and which direction is better.
 *
 * Two baselines differ from the CI Reset plan's, because later decisions moved them: a target inherited from a table rather than from the decisions that followed it is unreachable by construction.
 * The workflows target is 13, not the plan's 10: the two board workflows stay, and `auto-arm.yml` stays because drafts cannot be armed and it hosts the update-branch train.
 * The `redHours` label carries no word for attendance: its value is raw red-hours from `mainColour`, which knows nothing about who was looking, and its baseline stays 27.8 because it is the same measurement.
 *
 * `better: "down"` means a smaller number is the improvement. It is declared rather than inferred from
 * whether baseline exceeds target, because the two coincide today and would stop coinciding the moment a
 * metric passed its target -- at which point an inferred direction silently inverts.
 */
export const METRICS: MetricRow[] = [
  { key: "runsPerMerge", label: "workflow runs per merge", baseline: "17.2", target: "<= 3", better: "down" },
  { key: "passRate", label: "`ci` pass rate on pull requests, cancelled excluded", baseline: "72%", target: ">= 80%", better: "up" },
  { key: "nonProductRed", label: "red PRs whose failing job is NOT a product test", baseline: "2 in 3", target: "0", better: "down" },
  { key: "wallTime", label: "`ci` wall time on a pull request", baseline: "~2 min", target: "<= 5 min", better: "down" },
  { key: "repoReadingTests", label: "test files that read the repo rather than the product", baseline: "207", target: "<= 20", better: "down" },
  { key: "workflows", label: "workflows", baseline: "19", target: "13", better: "down" },
  { key: "redHours", label: "`main` red for N hours", baseline: "27.8", target: "0", better: "down" },
];

/**
 * The weekly red-hours figure, the one `main()` prints, and the only place it is built.
 *
 * An unreadable main is NOT MEASURED rather than 0, because an unreadable main is not a green one. The figure sums every red window in the page rather than reading the current streak, since a single current window reports 0 for a night with three breaks all fixed before the weekly read.
 *
 * `examined` is the settled runs the windows were read from, and the window names the page, because a sum over the newest runs is not "since the last trunk success".
 * @param colour the reading of main, from `mainColour`
 */
export function weeklyRedHoursFigure(colour: MainColourReading): Figure {
  if (!colour.readable) {
    return figure({ value: null, examined: 0, window: `the newest ${RUNS_PAGE_SIZE} trunk runs on main`,
      note: `NOT READ: ${colour.why ?? "main's colour could not be read"}` });
  }
  const summed = redHoursFigure(colour);
  return figure({ value: summed.value, examined: colour.examined,
    window: `red windows in the newest ${RUNS_PAGE_SIZE} trunk runs on main`,
    note: `${summed.note}; raw red-hours; attendance is not measured and is no longer implied by the label (#912)` });
}

/**
 * A figure is never a bare number. `examined` is how many things the measurement actually looked at, and
 * `window` is the period it covers, both rendered on the same line as the value, every week.
 *
 * A run count with no window is not a rate, and a guard census that reports 0 having globbed nothing is
 * indistinguishable from a real zero without its examined count.
 *
 * `value === null` means the measurement could not be made -- an empty population, a failed read -- and it
 * is NOT rendered as 0, 100% or a dash. See `renderFigure`.
 * @param given the measurement's fields
 * @param given.value the measured value, or `null` when it could not be made
 * @param given.examined how many things were examined
 * @param given.window the period the value covers
 * @param given.denominator what the value is a fraction of, when it is one
 * @param given.note anything else the reader needs
 */
export function figure({ value, examined, window, denominator = "", note = "" }: FigureFields): Figure {
  return { value, examined, window, denominator, note };
}

/**
 * The sum of every red window, and how it was arrived at. A single current window is the sampling assumption one layer up: it reports 0 for a night with three breaks all fixed before the weekly read.
 *
 * The rendered text names the window count and the runs examined, because a week with few merges has few
 * conclusions to read and must say so rather than presenting a quiet sheet as a clean one.
 * A clipped window understates the figure threefold, and a denominator is not a truncation warning, so `at least` goes on the value itself, because the value is what gets quoted.
 * @param given the red windows and how they were read
 * @param given.windows the red windows, from `redWindows`
 * @param given.examined the settled runs the windows were read from
 * @param given.pageBeginsMidRed whether the page begins mid-red, so the first window's start is unknown
 */
export function redHoursFigure({ windows, examined, pageBeginsMidRed = false }: ReturnType<typeof redWindows>): RedHoursFigure {
  const total = Math.round(windows.reduce((sum, w) => sum + w.hours, 0) * 10) / 10;
  const stillOpen = windows.some((w) => w.open);
  return {
    value: pageBeginsMidRed ? `at least ${total}` : String(total),
    note: `${windows.length} window(s) across ${examined} settled run(s) examined`
      + (pageBeginsMidRed ? "; the page BEGINS MID-RED, so the first window's start is unknown and this is a "
        + "lower bound" : "")
      + (stillOpen ? "; THE LAST IS STILL OPEN at the read" : ""),
  };
}

/**
 * The whole table. A metric with no figure renders as NOT MEASURED rather than being omitted: a row that disappears from a table reads as a metric nobody needed.
 * @param figures the figure of each metric, by its key
 */
export function renderTable(figures: Record<string, ReturnType<typeof figure>>): string {
  const header = "| metric | baseline, 9 Sept | target | this week | window and denominator |\n|---|---|---|---|---|";
  const rows = METRICS.map((metric) => renderFigure({
    metric,
    figure: figures[metric.key] ?? figure({ value: null, examined: 0, window: "not read" }),
  }));
  return [header, ...rows].join("\n");
}

/**
 * One table row: the value beside its baseline and target, so a number that moved the wrong way is visible
 * without arithmetic. **A figure with no value says what was examined instead**, never a blank or a zero.
 * @param given the metric and its figure
 * @param given.metric the metric the row is for
 * @param given.figure the figure to print, which the body calls `measurement`
 */
export function renderFigure({ metric, figure: measurement }: { metric: typeof METRICS[number]; figure: ReturnType<typeof figure>; }): string {
  const parts = [measurement.window, measurement.denominator, measurement.note].filter(Boolean).join("; ");
  const value = measurement.value === null
    ? `NOT MEASURED -- examined ${measurement.examined}`
    : `${measurement.value} (examined ${measurement.examined})`;
  return `| ${metric.label} | ${metric.baseline} | ${metric.target} | ${value} | ${parts} |`;
}
