/** The shadow report of one repository as the command prints it (HEY-643). PURE. */
import type { Spread } from "./measure.types.ts";
import type { Comparison, Outcomes, Shadow } from "./shadow.types.ts";

const PERCENT = 100;
/** The most files one page of a pull request's listing holds. A full page may not be the whole list, which is then not known. */
export const FILES_PAGE = 100;

const minutesText = ({ median, p90 }: Pick<Spread, "median" | "p90">): string =>
  (median === null || p90 === null ? "no sample" : `median ${median.toFixed(1)} min, p90 ${p90.toFixed(1)} min`);

/** The lines that say the `shadow` of a repository, with `perRun` runner minutes for each run, or null. PURE. */
export function shadowText(shadow: Shadow, perRun: number | null): string[] {
  const { history: { merged, failed, unapproved, runMinutes, measured }, rate, noInteraction, interaction } = shadow;
  const read = merged.filter(({ files }) => files !== null).length;
  return [
    `  replayed: ${merged.length} merged pull requests and ${failed.length} failed attempts (removals for failed checks), ${unapproved} left out for having no approval`,
    `  one run takes ${runMinutes.toFixed(1)} min and ${perRun === null ? "an unread number of" : perRun} runner minutes, whatever the size of its group`,
    `  files read for ${read} of ${merged.length} merged pull requests; one of ${FILES_PAGE} files or more, or not read, is grouped with none`,
    `  measured, the queue as it is: approval to merged ${minutesText(measured)}`,
    ...comparisonLines("no two changes fail together", noInteraction, perRun),
    ...comparisonLines(`as many attempts again fail only together, ${(rate * PERCENT).toFixed(1)}% of merged pull requests`, interaction, perRun),
  ];
}

/** Both rules of `comparison` under `title`, priced at `perRun`. PURE. */
function comparisonLines(title: string, comparison: Comparison, perRun: number | null): string[] {
  const { oneAtATime, grouped } = comparison;
  return [`  projection, ${title}:`, outcomesLine("one at a time", oneAtATime, perRun), outcomesLine("up to three", grouped, perRun)];
}

/** What `rule` did, as `outcomes` has it; its runner minutes only where `perRun`, the median of a merge group, was read. PURE. */
function outcomesLine(rule: string, outcomes: Outcomes, perRun: number | null): string {
  const { landed, returned, runs, runHours, landedPerRunHour, delay } = outcomes;
  const cost = perRun === null ? "runner minutes not read" : `${Math.round(runs * perRun)} runner minutes`;
  return `    ${rule}: landed ${landed}, returned ${returned}, ${runs} runs, ${cost}, ${runHours.toFixed(1)} h of runs, ${landedPerRunHour.toFixed(1)} landed per hour of runs, arrival to landing ${minutesText(delay)}`;
}
