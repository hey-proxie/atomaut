/** The DORA report as the lines `ceo` is handed. */
import { LOOKBACK_DAYS, UNKNOWN } from "../../dora/reading-rules.ts";
import { duration } from "../../dora/reading-text.ts";
import { present } from "../../lib/present.ts";
import type { DoraMetric, DoraReport, RepositoryReading } from "../dora.types.ts";
import { DORA_METRICS, metricState } from "./metric-table.ts";

/** One line per BLOCK: lead time's median and maximum are one sentence, so the table's second row of a block prints nothing. */
const PRINTED = DORA_METRICS.filter((metric, index) => DORA_METRICS.findIndex((first) => first.block === metric.block) === index);

/** @param metric @returns {string} ` (target under 30m)` beside the title, and nothing for a metric with no target */
const targetNote = (metric: DoraMetric): string => (metric.targetMinutes === null ? "" : ` (target under ${duration(metric.targetMinutes)})`);

/**
 * The DORA block as the text `ceo` is handed and posts on #928.
 * @param report the report to print
 */
export function renderDora(report: DoraReport): string[] {
  const head = `DORA ${report.date} -- the four metrics per repository, from the registry and GitHub, last ${LOOKBACK_DAYS} days (an unreadable source is "${UNKNOWN}", an empty one "undefined", neither is 0)`;
  if (report.repositories.length === 0) return [head, "- no repository is declared (`dora` in .agent-org/project.json is empty)"];
  return [head, ...packagesLine(report), ...report.repositories.flatMap(repositoryLines)];
}

/** @param reading @returns {string[]} */
function repositoryLines(reading: RepositoryReading): string[] {
  if (reading.status === "unknown") return [`- ${reading.repo}: ${UNKNOWN} -- ${reading.reason}. Not 0: nothing was measured.`];
  const age = reading.oldestUnreleasedMinutes === null ? "" : `; oldest unreleased merge is ${duration(reading.oldestUnreleasedMinutes)} old`;
  const lines = [reading.status === "no release yet" ? `- ${reading.repo}: no release yet${age}` : `- ${reading.repo}:`];
  const ancestry = reading.ancestry;
  if (typeof ancestry === "string" && ancestry.startsWith("github compare")) lines.push(`  Ancestry read from ${ancestry}`);
  return [...lines, ...PRINTED.map((metric) => metricLine(reading, metric))];
}

/**
 * @param reading the repository's reading
 * @param metric the metric to print
 */
const metricLine = (reading: RepositoryReading, metric: DoraMetric): string => {
  const state = metricState(reading, metric);
  const body = state.state === "value" ? metric.text(present(reading[metric.block], "the block a value was read from")) : `${state.state} -- ${state.reason}`;
  return `    ${metric.title}${targetNote(metric)}: ${body} (${metric.better} is better)`;
};

/**
 * Which npm package each npm repository's releases are read from: ONE, so a release of another package in it is not counted, and the page says so
 * rather than leaving a reader to assume every package is. A report cached before this field existed names none, and prints no line.
 * @param report the report whose repositories are listed
 */
function packagesLine(report: DoraReport): string[] {
  const read = report.repositories.filter((reading) => reading.npmPackage).map((reading) => `${reading.repo} reads \`${reading.npmPackage}\``);
  return read.length === 0 ? [] : [`- npm releases are read from ONE package per repository (a release of another is not a deployment here): ${read.join("; ")}`];
}
