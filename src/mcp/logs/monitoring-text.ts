/**
 * A monitoring read as text, for the command and the tool. PURE.
 * @module
 */
import type { MonitoringRead, MonitoringText, StoredFigures } from "./monitoring.types.ts";

const iso = (at: number): string => `${new Date(at).toISOString().slice(0, 19)}Z`;

/** The head, which says the window (`since`, `until`, `step`) and everything that was left out (`hidden`, `cut`), and one line for each of the `lines` or `series`. */
export function monitoringText({ since, until, lines, series = [], step, hidden, cut }: MonitoringRead): MonitoringText {
  const isLogs = lines !== undefined;
  const rows = isLogs
    ? lines.map(({ time, host, unit, level, text }) => `${time} ${host} ${unit} [${level}] ${text.replaceAll("\n", "\n    ")}`)
    : series.map((each) => seriesLine(each));
  const what = isLogs ? `${rows.length} line(s)` : `${rows.length} series`;
  const stepWords = step === undefined ? "" : `, a point every ${step} s`;
  const secret = hidden === undefined || hidden === 0 ? [] : [`Hidden: ${hidden} row(s) that look like they hold a secret.`];
  const head = [`${what} from ${iso(since)} to ${iso(until)}${stepWords}.`, ...secret, ...cut.map((each) => `Cut: ${each}.`)].join("\n");
  return { head, lines: rows };
}

/** One series in one line: its name and `labels`, then how many `points` it has, the newest, the least and the most. */
function seriesLine({ labels, points }: StoredFigures): string {
  const { __name__: name = "", ...rest } = labels;
  const named = `${name}{${Object.entries(rest).map(([label, value]) => `${label}=${JSON.stringify(value)}`).join(",")}}`;
  const values = points.map(([, value]) => Number(value));
  const newest = points.at(-1);
  if (newest === undefined) return `${named}: no point`;
  return `${named}: ${points.length} point(s), newest ${newest[1]} at ${iso(newest[0] * 1000)}, least ${Math.min(...values)}, most ${Math.max(...values)}`;
}
